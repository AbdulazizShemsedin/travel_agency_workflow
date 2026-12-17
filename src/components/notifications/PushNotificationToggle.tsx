"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Bell,
  BellOff,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Send,
  ExternalLink,
  ShieldCheck,
  KeyRound,
  Database,
  RefreshCw,
} from "lucide-react";
import { toast as sonnerToast } from "sonner";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getLiveAlertsV2,
  setAlertStateV2,
  getPushSubscriptionStatusV2,
  sendTestPushV2,
  regenerateVapidKeysV2,
  V2LiveAlertItem,
} from "@/lib/api/v2/notifications";
import {
  classifyNotificationPriority,
  getAlertStableKey,
  hasAlertKeyBeenSeen,
  isAlertUnread,
  markAlertKeysDelivered,
  resolveNotificationTarget,
  sanitizeNotificationText,
  selectLiveAlertsToToast,
  sortLiveAlertsByPriority,
} from "@/lib/notifications/presentation";
import {
  getBlockedPermissionGuidance,
  syncOrRecoverPushSubscription,
  unregisterDevicePushSubscription,
  type PushRegistrationStatus,
} from "@/lib/notifications/pushSubscription";
import {
  testStorageConnectionV2,
  V2StorageConnectionStatus,
} from "@/lib/api/v2/storage";
import { useAuth } from "@/components/providers/AuthProvider";

export function PushNotificationToggle() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, roles, authUser } = useAuth();
  const [isPushEnabled, setIsPushEnabled] = React.useState<boolean>(false);
  const [pushStatus, setPushStatus] = React.useState<PushRegistrationStatus>("default");
  const [permissionState, setPermissionState] = React.useState<NotificationPermission | "unsupported">("default");
  const [isSupported, setIsSupported] = React.useState<boolean>(true);
  const [isLoading, setIsLoading] = React.useState<boolean>(false);
  const [isModalOpen, setIsModalOpen] = React.useState<boolean>(false);
  const [isPopoverOpen, setIsPopoverOpen] = React.useState<boolean>(false);
  const [modalAction, setModalAction] = React.useState<"enable" | "disable">("enable");
  const [toastFeedback, setToastFeedback] = React.useState<{ text: string; type: "success" | "error" } | null>(null);

  // Admin Diagnostics States
  const [isRegenVapidModalOpen, setIsRegenVapidModalOpen] = React.useState<boolean>(false);
  const [isRegeneratingVapid, setIsRegeneratingVapid] = React.useState<boolean>(false);
  const [isStorageModalOpen, setIsStorageModalOpen] = React.useState<boolean>(false);
  const [isTestingStorage, setIsTestingStorage] = React.useState<boolean>(false);
  const [storageStatus, setStorageStatus] = React.useState<V2StorageConnectionStatus | null>(null);

  // Check if caller is System Manager or Administrator
  const isSystemManagerOrAdmin = React.useMemo(() => {
    const emailOrName = (authUser?.email || authUser?.full_name || "").toLowerCase().trim();
    if (emailOrName === "administrator") return true;
    if (!Array.isArray(roles)) return false;
    return roles.some((r) => {
      const norm = String(r).trim().toLowerCase();
      return norm === "system manager" || norm === "administrator" || norm === "admin";
    });
  }, [authUser, roles]);

  // Fetch authoritative server-backed live alerts for internal staff (every 30s + on tab visibility return)
  const { data: liveAlertsData } = useQuery({
    queryKey: ["v2_live_alerts"],
    queryFn: getLiveAlertsV2,
    enabled: Boolean(user),
    staleTime: 0,
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
  });

  // Visibility-aware synchronization when user switches back to an open agency tab
  React.useEffect(() => {
    if (!user || typeof document === "undefined" || typeof window === "undefined") return;
    const syncAlertsNow = () => {
      if (document.visibilityState === "visible") {
        void queryClient.invalidateQueries({ queryKey: ["v2_live_alerts"] });
        void queryClient.invalidateQueries({ queryKey: ["v2_sent_notifications"] });
        void queryClient.invalidateQueries({ queryKey: ["v2_my_todos"] });
      }
    };
    document.addEventListener("visibilitychange", syncAlertsNow);
    window.addEventListener("focus", syncAlertsNow);
    return () => {
      document.removeEventListener("visibilitychange", syncAlertsNow);
      window.removeEventListener("focus", syncAlertsNow);
    };
  }, [queryClient, user]);

  // Helper to show one deduplicated in-app alert toast with safe route action
  const showAlertToast = React.useCallback(
    (alert: Partial<V2LiveAlertItem> & { url?: string; tag?: string }) => {
      const priority = classifyNotificationPriority(alert);
      const target = resolveNotificationTarget(alert, { isAgency: false });
      const title = sanitizeNotificationText(alert.title || "Operational Alert", "Operational Alert");
      const rawBody = sanitizeNotificationText(alert.body || alert.description || "");
      const candidateTag =
        alert.applicant_name && !title.includes(alert.applicant_name) && !rawBody.includes(alert.applicant_name)
          ? `${alert.applicant_name}${alert.passport_number ? ` (${alert.passport_number})` : ""}`
          : "";
      const description = [candidateTag, rawBody].filter(Boolean).join(" — ");
      const key = getAlertStableKey(alert);

      const toastOptions = {
        id: `live-alert-${key || Date.now()}`,
        description: description || undefined,
        action: {
          label: target.label,
          onClick: () => {
            router.push(target.href);
          },
        },
        duration: priority.rank <= 2 ? 10000 : 7500,
      };

      if (priority.toastVariant === "error") {
        sonnerToast.error(title, toastOptions);
      } else if (priority.toastVariant === "info") {
        sonnerToast.info(title, toastOptions);
      } else {
        sonnerToast.warning(title, toastOptions);
      }
    },
    [router]
  );

  // Listen for Service Worker messages: foreground push -> immediate toast (no OS duplicate), background push -> dedup key
  React.useEffect(() => {
    if (!user || typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;

    const handleSwMessage = (event: MessageEvent) => {
      const msg = event?.data;
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "PUSH_FOREGROUND_ALERT" && msg.alert) {
        const alert = msg.alert as V2LiveAlertItem & { tag?: string; url?: string };
        const key = String(alert.alert_key || alert.tag || getAlertStableKey(alert)).trim();
        if (key && hasAlertKeyBeenSeen(user, key)) {
          return;
        }
        if (key) {
          markAlertKeysDelivered(user, [key]);
        }
        showAlertToast(alert);
        void queryClient.invalidateQueries({ queryKey: ["v2_live_alerts"] });
        void queryClient.invalidateQueries({ queryKey: ["v2_sent_notifications"] });
        void queryClient.invalidateQueries({ queryKey: ["v2_my_todos"] });
      } else if (msg.type === "PUSH_BACKGROUND_DELIVERED") {
        const key = String(msg.alert_key || "").trim();
        if (key) {
          markAlertKeysDelivered(user, [key]);
        }
        void queryClient.invalidateQueries({ queryKey: ["v2_live_alerts"] });
        void queryClient.invalidateQueries({ queryKey: ["v2_sent_notifications"] });
        void queryClient.invalidateQueries({ queryKey: ["v2_my_todos"] });
      }
    };

    navigator.serviceWorker.addEventListener("message", handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener("message", handleSwMessage);
    };
  }, [queryClient, showAlertToast, user]);

  const sortedLiveAlerts = React.useMemo<V2LiveAlertItem[]>(() => {
    return sortLiveAlertsByPriority(liveAlertsData?.alerts || []);
  }, [liveAlertsData?.alerts]);

  const unreadAlertsCount = React.useMemo<number>(() => {
    if (typeof liveAlertsData?.unread_count === "number") {
      return liveAlertsData.unread_count;
    }
    return sortedLiveAlerts.filter((a) => isAlertUnread(a)).length;
  }, [liveAlertsData?.unread_count, sortedLiveAlerts]);

  // Fetch authoritative backend subscription status
  const { data: serverPushStatus } = useQuery({
    queryKey: ["push_subscription_status", user],
    queryFn: getPushSubscriptionStatusV2,
    enabled: Boolean(user),
    staleTime: 15000,
  });

  // 1. Register /sw.js, check device permission + PushManager state, and auto-recover already-granted subscriptions cleanly
  React.useEffect(() => {
    if (typeof window === "undefined") return;

    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
      setIsSupported(false);
      setPushStatus("unsupported");
      setPermissionState("unsupported");
      setIsPushEnabled(false);
      return;
    }

    setPermissionState(Notification.permission);
    if (!user) return;

    let cancelled = false;
    void (async () => {
      const outcome = await syncOrRecoverPushSubscription({
        userKey: user,
        userInitiated: false,
        serverSubscribed: serverPushStatus?.subscribed,
      });
      if (cancelled) return;
      setPushStatus(outcome.status);
      setPermissionState(outcome.permission);
      setIsPushEnabled(outcome.isPushEnabled);
      if (outcome.recovered) {
        void queryClient.invalidateQueries({ queryKey: ["push_subscription_status", user] });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [queryClient, serverPushStatus?.subscribed, user]);

  // 2. Prompt user once on first session if desktop notifications are not yet enabled (skip when blocked or already active)
  React.useEffect(() => {
    if (
      user &&
      isSupported &&
      !isPushEnabled &&
      pushStatus === "default" &&
      permissionState === "default"
    ) {
      const storageKey = `push_prompt_shown_${user.toLowerCase()}`;
      const alreadyPrompted = localStorage.getItem(storageKey) || sessionStorage.getItem(storageKey);

      if (!alreadyPrompted) {
        localStorage.setItem(storageKey, "true");
        sessionStorage.setItem(storageKey, "true");
        const timer = setTimeout(() => {
          sonnerToast.warning("Enable Desktop Notifications", {
            description: "Allow desktop notifications so urgent flight and deadline alerts reach you even in background tabs.",
            action: {
              label: "Enable",
              onClick: () => {
                setModalAction("enable");
                setIsModalOpen(true);
              },
            },
            duration: 9000,
          });
        }, 1500);

        return () => clearTimeout(timer);
      }
    }
  }, [isPushEnabled, isSupported, permissionState, pushStatus, user]);

  // Server-backed Live Alert Toast Dispatcher (deduped across 30s polls, SW messages, refreshes & tabs)
  React.useEffect(() => {
    if (!user) return;
    if (!sortedLiveAlerts || sortedLiveAlerts.length === 0) return;

    const { toShow, overflowCount } = selectLiveAlertsToToast(sortedLiveAlerts, user, 2);
    if (toShow.length === 0) return;

    toShow.forEach((alert) => {
      showAlertToast(alert);
    });

    if (overflowCount > 0) {
      sonnerToast.warning(`${overflowCount} more urgent alert${overflowCount === 1 ? "" : "s"}`, {
        id: `live-alerts-overflow-${user.toLowerCase()}`,
        description: "Open the notification center to review all pending alerts.",
        action: {
          label: "Open Center",
          onClick: () => router.push("/notifications?tab=attention"),
        },
        duration: 6000,
      });
    }
  }, [router, showAlertToast, sortedLiveAlerts, user]);

  const showFeedback = (text: string, type: "success" | "error" = "success") => {
    const cleanText = type === "error" ? formatCleanErrorMessage(text) : text;
    setToastFeedback({ text: cleanText, type });
    setTimeout(() => setToastFeedback(null), 4500);
  };

  const handleOpenPushModal = (action: "enable" | "disable") => {
    if (!isSupported) {
      showFeedback("Web Push is not supported in this browser.", "error");
      return;
    }
    setModalAction(action);
    setIsModalOpen(true);
    setIsPopoverOpen(false);
  };

  // 3. Enable Push Notifications (user-initiated)
  const handleEnablePush = async () => {
    setIsLoading(true);
    try {
      const outcome = await syncOrRecoverPushSubscription({
        userKey: user,
        userInitiated: true,
        serverSubscribed: serverPushStatus?.subscribed,
      });

      setPushStatus(outcome.status);
      setPermissionState(outcome.permission);
      setIsPushEnabled(outcome.isPushEnabled);

      if (outcome.status !== "active") {
        showFeedback(outcome.message || "Notification permission was not granted by your browser.", "error");
        if (outcome.status !== "denied") {
          setIsModalOpen(false);
        }
        return;
      }

      queryClient.invalidateQueries({ queryKey: ["push_subscription_status"] });
      setIsModalOpen(false);
      showFeedback("✓ Desktop push notifications successfully enabled!");
      sonnerToast.success("Push Notifications Enabled", {
        description: "You will now receive instant alerts while working here or in the background.",
      });
    } catch (err: any) {
      console.error("Error enabling push notifications:", err);
      showFeedback(err?.message || "Failed to enable push notifications.", "error");
    } finally {
      setIsLoading(false);
    }
  };

  // 4. Disable Push Notifications on this device
  const handleDisablePush = async () => {
    setIsLoading(true);
    try {
      await unregisterDevicePushSubscription(user);
      setPushStatus("opted_out");
      setIsPushEnabled(false);
      setIsModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["push_subscription_status"] });
      showFeedback("Desktop push notifications have been disabled on this device.");
      sonnerToast.info("Push Notifications Disabled", {
        description: "You will no longer receive desktop OS notifications on this browser.",
      });
    } catch (err: any) {
      console.error("Error disabling push notifications:", err);
      showFeedback(err?.message || "Failed to disable push notifications.", "error");
    } finally {
      setIsLoading(false);
    }
  };

  // 5. Send Test Notification via backend notification_api.send_test_push
  const handleSendTestPush = async () => {
    try {
      setIsLoading(true);
      const res = await sendTestPushV2();
      if (res?.error) {
        showFeedback(`Test alert refused: ${res.error}`, "error");
        sonnerToast.error("Test alert refused", { description: res.error });
      } else {
        showFeedback("Test alert sent!", "success");
        sonnerToast.success("Test alert sent", { description: "A test push alert has been dispatched." });
      }
    } catch (err: any) {
      showFeedback(err?.message || "Test alert failed", "error");
      sonnerToast.error("Test alert failed", { description: err?.message || String(err) });
    } finally {
      setIsLoading(false);
    }
  };

  // 6. Admin: Reset Notification Security Keys
  const handleRegenerateVapid = async () => {
    setIsRegeneratingVapid(true);
    try {
      await regenerateVapidKeysV2();
      sonnerToast.success("Notification Keys Reset", {
        description: "New security keys were created. Existing connections have been reset.",
      });
      setIsPushEnabled(false);
      localStorage.removeItem("push_notifications_enabled");
      setIsRegenVapidModalOpen(false);
      queryClient.invalidateQueries({ queryKey: ["v2_live_alerts"] });
      queryClient.invalidateQueries({ queryKey: ["push_subscription_status"] });
      showFeedback("Notification keys reset. Please turn alerts back on.", "success");
    } catch (err: any) {
      sonnerToast.error("Reset Failed", {
        description: err?.message || "Failed to reset notification keys.",
      });
    } finally {
      setIsRegeneratingVapid(false);
    }
  };

  // 7. Admin: Test R2 Storage Connection
  const handleTestStorage = async () => {
    setIsTestingStorage(true);
    try {
      const res = await testStorageConnectionV2();
      setStorageStatus(res);
      if (res.status === "success") {
        sonnerToast.success("R2 Storage Connected", {
          description: res.message || `Bucket '${res.bucket}' verified read/write.`,
        });
      } else {
        sonnerToast.error("Storage Status", {
          description: res.message || "Storage connection could not be established.",
        });
      }
    } catch (err: any) {
      setStorageStatus({
        status: "error",
        message: "Unable to connect to document storage. Please try again.",
      });
      sonnerToast.error("Storage Check Failed", {
        description: "Unable to reach document storage service. Please check your connection or try again.",
      });
    } finally {
      setIsTestingStorage(false);
    }
  };

  const tooltipLabel = isPushEnabled
    ? "Notifications • Desktop Push: Active (Click to view & manage)"
    : "Notifications • Desktop Push: Disabled (Click to view & enable)";

  return (
    <>
      {/* Toast Feedback */}
      {toastFeedback && (
        <div
          className={`fixed top-4 right-4 z-50 p-3.5 rounded-xl border shadow-xl flex items-center gap-2 text-xs font-semibold animate-in slide-in-from-top-3 duration-200 ${
            toastFeedback.type === "success"
              ? "bg-emerald-50 dark:bg-emerald-950 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200"
              : "bg-rose-50 dark:bg-rose-950 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200"
          }`}
        >
          {toastFeedback.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          )}
          <span>{toastFeedback.text}</span>
        </div>
      )}

      {/* Unified Single Notifications Popover Trigger */}
      <Popover open={isPopoverOpen} onOpenChange={setIsPopoverOpen}>
        <PopoverTrigger asChild>
          <div className="relative group inline-flex items-center">
            <button
              type="button"
              aria-label={tooltipLabel}
              className={`relative flex h-10 w-10 items-center justify-center rounded-xl border transition-all cursor-pointer ${
                isPushEnabled
                  ? unreadAlertsCount > 0 && !isPopoverOpen
                    ? "border-emerald-400 dark:border-emerald-500/80 bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 shadow-sm hover:bg-emerald-100/80 dark:hover:bg-emerald-900/70 animate-bell-halo"
                    : "border-emerald-300/90 dark:border-emerald-700/80 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100/80 dark:hover:bg-emerald-900/60"
                  : unreadAlertsCount > 0 && !isPopoverOpen
                  ? "border-rose-400 dark:border-rose-500/80 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400 shadow-sm hover:bg-rose-100/80 dark:hover:bg-rose-900/60 animate-bell-halo"
                  : "border-slate-300 dark:border-[#2c2c35] bg-slate-50 dark:bg-[#141418] text-rose-500 dark:text-rose-400 hover:bg-slate-100 dark:hover:bg-[#1c1c22]"
              }`}
            >
              {isPushEnabled ? (
                <>
                  {/* Active Green Push Dot in Top-Left (non-overlapping with Top-Right unread counter) */}
                  <span className="absolute top-1 left-1 flex h-2.5 w-2.5 pointer-events-none">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-80"></span>
                    <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-emerald-500 ring-1 ring-white dark:ring-[#141418]"></span>
                  </span>
                  <Bell
                    strokeWidth={2.2}
                    className={`h-5 w-5 text-emerald-700 dark:text-emerald-400 ${
                      !isPopoverOpen && unreadAlertsCount > 0 ? "animate-bell-attention" : ""
                    }`}
                  />
                </>
              ) : (
                <>
                  {/* Inactive Red Slashed Bell */}
                  <BellOff
                    strokeWidth={2.2}
                    className={`h-5 w-5 text-rose-600 dark:text-rose-400 ${
                      !isPopoverOpen && unreadAlertsCount > 0 ? "animate-bell-attention" : ""
                    }`}
                  />
                </>
              )}

              {/* In-App Unread Counter Badge in Top-Right */}
              {unreadAlertsCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 flex h-5 min-w-[20px] px-1 items-center justify-center rounded-full bg-rose-600 text-[11px] font-bold text-white ring-2 ring-white dark:ring-[#121215] shadow-sm">
                  {!isPopoverOpen && (
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-60 pointer-events-none" />
                  )}
                  <span className="relative">
                    {unreadAlertsCount > 9 ? "9+" : unreadAlertsCount}
                  </span>
                </span>
              )}
            </button>

            {/* Hover Tooltip showing Push status */}
            <div className="pointer-events-none absolute top-full mt-2 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-slate-900 dark:bg-zinc-800 text-white px-2.5 py-1 text-[11px] font-medium shadow-xl opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-50">
              {tooltipLabel}
              <div className="absolute -top-1 left-1/2 -translate-x-1/2 border-x-4 border-x-transparent border-b-4 border-b-slate-900 dark:border-b-zinc-800" />
            </div>
          </div>
        </PopoverTrigger>

        {/* Notifications Popover Content */}
        <PopoverContent align="end" className="w-88 p-0 shadow-2xl border-slate-200 dark:border-[#26262d] bg-white dark:bg-[#121215] rounded-xl overflow-hidden">
          {/* 1. Header Bar */}
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-[#222227] px-4 py-3 bg-slate-50/80 dark:bg-[#16161b]">
            <div className="flex items-center gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-white">
                Notifications
              </h4>
              <span className="rounded-full bg-slate-200 dark:bg-[#252530] px-2 py-0.2 text-[10px] font-bold text-slate-700 dark:text-zinc-300">
                {unreadAlertsCount}
              </span>
            </div>
            <Link
              href="/notifications"
              onClick={() => setIsPopoverOpen(false)}
              className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
            >
              View all
            </Link>
          </div>

          {/* 2. Desktop Push Notification Status Sub-Bar */}
          <div className="flex items-center justify-between px-3.5 py-2 bg-slate-100/70 dark:bg-[#181820] border-b border-slate-200/80 dark:border-[#222227] text-xs">
            <div className="flex items-center gap-1.5 font-medium">
              {isPushEnabled ? (
                <>
                  <span className="relative flex h-2 w-2">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                  </span>
                  <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                    Desktop Push: Active
                  </span>
                </>
              ) : (
                <>
                  <span className="h-2 w-2 rounded-full bg-rose-500" />
                  <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                    Desktop Push: Disabled
                  </span>
                </>
              )}
            </div>

            {isPushEnabled ? (
              <button
                type="button"
                onClick={() => handleOpenPushModal("disable")}
                className="text-[11px] font-bold text-slate-500 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 underline cursor-pointer"
              >
                Turn Off
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleOpenPushModal("enable")}
                className="px-2 py-0.5 rounded-md bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 text-white text-[10px] font-bold transition shadow-2xs cursor-pointer"
              >
                Enable desktop notifications
              </button>
            )}
          </div>

          {/* 3. Notification List */}
          <div className="divide-y divide-slate-100 dark:divide-[#222227] text-xs max-h-72 overflow-y-auto">
            {sortedLiveAlerts.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-400 dark:text-zinc-500">
                No active operational alerts. Everything is up to date.
              </div>
            ) : (
              sortedLiveAlerts.slice(0, 5).map((alert, idx) => {
                const key = getAlertStableKey(alert);
                const priority = classifyNotificationPriority(alert);
                const target = resolveNotificationTarget(alert, { isAgency: false });
                const title = sanitizeNotificationText(alert.title, "Operational Alert");
                const body = sanitizeNotificationText(alert.body || alert.description || "");
                const badgeClass =
                  priority.rank <= 2
                    ? "bg-rose-100 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400"
                    : priority.rank <= 4
                    ? "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400"
                    : "bg-slate-100 text-slate-700 dark:bg-zinc-800 dark:text-zinc-300";

                return (
                  <Link
                    key={key || idx}
                    href={target.href}
                    onClick={() => {
                      setIsPopoverOpen(false);
                      if (key && isAlertUnread(alert)) {
                        setAlertStateV2(key, "Read")
                          .then(() => queryClient.invalidateQueries({ queryKey: ["v2_live_alerts"] }))
                          .catch(() => {});
                      }
                    }}
                    className="block p-3 hover:bg-slate-50 dark:hover:bg-[#18181f] transition"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-slate-900 dark:text-zinc-100 truncate">
                        {title}
                      </p>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded-full shrink-0 ${badgeClass}`}>
                        {priority.label}
                      </span>
                    </div>
                    {body && (
                      <p className="text-[11px] text-slate-500 dark:text-zinc-400 mt-0.5 line-clamp-2">
                        {body}
                      </p>
                    )}
                    <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono mt-1">
                      <span>{alert.applicant_name ? `${alert.applicant_name}${alert.passport_number ? ` (${alert.passport_number})` : ""}` : target.label}</span>
                      <span>{alert.created_at || alert.creation || ""}</span>
                    </div>
                  </Link>
                );
              })
            )}
          </div>

          {/* 4. Footer */}
          <div className="border-t border-slate-100 dark:border-[#222227] p-2.5 bg-slate-50/50 dark:bg-[#15151a] flex items-center justify-between">
            <Link
              href="/notifications"
              onClick={() => setIsPopoverOpen(false)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 dark:text-zinc-300 hover:text-emerald-700 dark:hover:text-emerald-400 transition"
            >
              <span>Notification Center</span>
              <ExternalLink className="h-3 w-3" />
            </Link>
          </div>
        </PopoverContent>
      </Popover>

      {/* Push Notification Enable / Disable Modal */}
      <Dialog open={isModalOpen} onOpenChange={setIsModalOpen}>
        <DialogContent className="sm:max-w-md dark:bg-[#121216] dark:border-[#26262f]">
          <DialogHeader>
            <div>
              <DialogTitle className="text-base font-bold text-slate-900 dark:text-white">
                {modalAction === "enable"
                  ? "Turn On Notifications"
                  : "Turn Off Notifications"}
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
                Browser and computer alerts
              </DialogDescription>
            </div>
          </DialogHeader>

          {modalAction === "enable" ? (
            <div className="space-y-3 text-xs text-slate-600 dark:text-zinc-300 leading-relaxed py-2">
              {permissionState === "denied" ? (
                <div className="rounded-xl border border-rose-200 dark:border-rose-800/80 bg-rose-50/90 dark:bg-rose-950/40 p-3.5 space-y-2 text-xs text-rose-900 dark:text-rose-200">
                  <p className="font-bold flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
                    Browser permission is currently blocked
                  </p>
                  <p className="leading-relaxed">{getBlockedPermissionGuidance()}</p>
                </div>
              ) : (
                <>
                  <p>
                    Get real-time alerts on your computer or phone when applicants or flights are updated.
                  </p>
                  <div className="rounded-xl border border-slate-200 dark:border-[#222227] bg-slate-50/80 dark:bg-[#16161b] p-3.5 space-y-1.5 text-xs">
                    <div className="text-slate-800 dark:text-zinc-200 font-medium">
                      • Alerts for flights, visas, medicals, LMIS updates, and complaints
                    </div>
                    <div className="text-slate-800 dark:text-zinc-200 font-medium">
                      • In-app toast while viewing this page; desktop alert in background tabs
                    </div>
                    <div className="text-slate-800 dark:text-zinc-200 font-medium">
                      • You can turn this off at any time
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Click <strong>Enable desktop notifications</strong>, then click <strong>Allow</strong> in your browser popup.
                  </p>
                </>
              )}
            </div>
          ) : (
            <div className="space-y-3 text-xs text-slate-600 dark:text-zinc-300 leading-relaxed py-2">
              <p>
                Turn off notifications on this computer?
              </p>
              <p className="text-slate-500 dark:text-zinc-400">
                You will not receive instant alerts on this device. You can turn notifications back on at any time.
              </p>
            </div>
          )}

          <DialogFooter className="flex flex-row items-center justify-between sm:justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#222227]">
            {modalAction === "disable" && isPushEnabled ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleSendTestPush}
                className="text-xs rounded-xl border-slate-200 dark:border-[#26262f]"
              >
                <Send className="mr-1.5 h-3.5 w-3.5 text-blue-600" />
                Test Alert
              </Button>
            ) : (
              <div />
            )}

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsModalOpen(false)}
                disabled={isLoading}
                className="rounded-xl border-slate-200 dark:border-[#26262f] text-xs"
              >
                Cancel
              </Button>

              {modalAction === "enable" ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={handleEnablePush}
                  disabled={isLoading || permissionState === "denied"}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl text-xs"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Turning On...
                    </>
                  ) : permissionState === "denied" ? (
                    "Blocked in Browser Settings"
                  ) : (
                    "Enable desktop notifications"
                  )}
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  onClick={handleDisablePush}
                  disabled={isLoading}
                  className="bg-rose-600 hover:bg-rose-700 text-white font-semibold rounded-xl text-xs"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Turning Off...
                    </>
                  ) : (
                    "Turn Off"
                  )}
                </Button>
              )}
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {/* VAPID Keypair Regeneration Admin Dialog */}
      <Dialog open={isRegenVapidModalOpen} onOpenChange={setIsRegenVapidModalOpen}>
        <DialogContent className="sm:max-w-md dark:bg-[#121216] dark:border-[#26262f]">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-amber-500" />
              Regenerate Notification Security Keys
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400 mt-2">
              Regenerating notification security keys creates a fresh connection key.
              <span className="block mt-2 font-semibold text-rose-600 dark:text-rose-400">
                Warning: This resets push notifications for all team members. Everyone will need to re-enable notifications on their devices.
              </span>
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4 flex sm:justify-between items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setIsRegenVapidModalOpen(false)}
              disabled={isRegeneratingVapid}
              className="text-xs"
            >
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleRegenerateVapid}
              disabled={isRegeneratingVapid}
              className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs cursor-pointer"
            >
              {isRegeneratingVapid ? (
                <>
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  Regenerating...
                </>
              ) : (
                "Confirm & Regenerate Keys"
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* R2 Storage Connection Test Dialog */}
      <Dialog open={isStorageModalOpen} onOpenChange={setIsStorageModalOpen}>
        <DialogContent className="sm:max-w-md dark:bg-[#121216] dark:border-[#26262f]">
          <DialogHeader>
            <DialogTitle className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Database className="h-4 w-4 text-emerald-500" />
              Document Storage Status
            </DialogTitle>
            <DialogDescription className="text-xs text-slate-500 dark:text-zinc-400">
              Verifies file storage connection and upload readiness.
            </DialogDescription>
          </DialogHeader>

          <div className="my-2 p-3.5 rounded-xl border border-slate-200 dark:border-[#26262f] bg-slate-50 dark:bg-[#16161c] space-y-2 text-xs">
            {isTestingStorage ? (
              <div className="flex items-center justify-center py-6 gap-2 text-slate-500">
                <Loader2 className="h-5 w-5 animate-spin text-emerald-600" />
                <span>Checking document storage connection...</span>
              </div>
            ) : storageStatus ? (
              <>
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-500 dark:text-zinc-400">Connection Status:</span>
                  <span
                    className={`font-bold px-2 py-0.5 rounded-full text-[11px] ${
                      storageStatus.status === "success"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                    }`}
                  >
                    {storageStatus.status === "success" ? "Connected" : "Error"}
                  </span>
                </div>
                {storageStatus.bucket && (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500 dark:text-zinc-400">Storage Container:</span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-zinc-200">
                      {storageStatus.bucket}
                    </span>
                  </div>
                )}
                {storageStatus.public_url_base && (
                  <div className="flex flex-col gap-0.5">
                    <span className="text-slate-500 dark:text-zinc-400">Public Document Address:</span>
                    <span className="font-mono text-[10px] text-slate-600 dark:text-zinc-300 truncate">
                      {storageStatus.public_url_base}
                    </span>
                  </div>
                )}
                <div className="pt-2 border-t border-slate-200/80 dark:border-[#26262f]">
                  <p className="text-[11px] text-slate-600 dark:text-zinc-300">
                    {storageStatus.message}
                  </p>
                </div>
              </>
            ) : null}
          </div>

          <DialogFooter className="mt-3 flex sm:justify-between items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={handleTestStorage}
              disabled={isTestingStorage}
              className="text-xs cursor-pointer"
            >
              <RefreshCw className={`mr-1.5 h-3 w-3 ${isTestingStorage ? "animate-spin" : ""}`} />
              Re-test Connection
            </Button>
            <Button
              size="sm"
              onClick={() => setIsStorageModalOpen(false)}
              className="bg-emerald-800 hover:bg-emerald-900 dark:bg-emerald-700 text-white font-bold text-xs"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
