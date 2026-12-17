"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Settings,
  Save,
  Building2,
  Phone,
  Mail,
  CreditCard,
  Clock,
  Loader2,
  Upload,
  Trash2,
  Image as ImageIcon,
  ShieldAlert,
  MapPin,
  RefreshCw,
  Bell,
  Coins,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Plus,
  Send,
  KeyRound,
  ShieldCheck,
  Check,
  AlertTriangle,
  Info,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useAuth } from "@/components/providers/AuthProvider";
import { ReminderSettingsPanel } from "@/components/settings/ReminderSettingsPanel";
import { isAdminUser } from "@/lib/auth/permissions";
import { getFileDownloadUrl } from "@/lib/api/v2/documents";
import {
  getCompanySettingsV2,
  updateCompanySettingsV2,
  setCompanyImageV2,
  getTimeZoneV2,
  setTimeZoneV2,
  getMoneySettingsV2,
  setFxRateV2,
  fetchFxRatesNowV2,
} from "@/lib/api/v2/finance";
import { regenerateVapidKeysV2, sendTestPushV2 } from "@/lib/api/v2/notifications";
import {
  getExchangeRateSettingsV2,
  updateExchangeRateSettingsV2,
  getNotificationSettingsV2,
  updateNotificationSettingsV2,
  listCorridorsV2,
  updateCorridorFeesV2,
  V2ExchangeRateSettings,
  V2NotificationSettings,
  V2CorridorConfig,
  V2CorridorFeeItem,
} from "@/lib/api/v2/settings";
import {
  getCorridorStepsV2,
  REGISTERED_WORKFLOW_COUNTRIES,
  V2CorridorStepDefinition,
} from "@/lib/api/v2/corridor";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";
import { cn } from "@/lib/utils";

const COMMON_TIMEZONES = [
  { value: "Africa/Addis_Ababa", label: "Africa/Addis_Ababa (EAT, UTC+3)" },
  { value: "Asia/Riyadh", label: "Asia/Riyadh (AST, UTC+3)" },
  { value: "Asia/Kuwait", label: "Asia/Kuwait (AST, UTC+3)" },
  { value: "Asia/Dubai", label: "Asia/Dubai (GST, UTC+4)" },
  { value: "UTC", label: "UTC (Coordinated Universal Time)" },
];

function SettingsPageContent() {
  const searchParams = useSearchParams();
  const tabParam = searchParams?.get("tab");
  const queryClient = useQueryClient();
  const { authUser, user, roles, isReadOnly } = useAuth();

  const userRoles = Array.isArray(roles) ? roles.map((r) => String(r)) : [];
  const isAdmin = Boolean(
    isAdminUser(authUser) ||
    user === "Administrator" ||
    userRoles.some((r) => ["Admin", "Administrator", "System Manager"].includes(r)) ||
    (authUser?.email || "").toLowerCase() === "administrator"
  );
  const isFinanceManager = userRoles.some((r) => ["Finance Manager"].includes(r));
  const isManager = userRoles.some((r) => ["Manager"].includes(r));
  const isReadOnlyUser = isReadOnly() && !isAdmin && !isManager;

  // Active section tab: Company, Exchange Rates, Notifications, Corridor Fees
  const [settingsTab, setSettingsTab] = React.useState<
    "company" | "exchange" | "notifications" | "corridors"
  >(() => {
    if (
      tabParam === "company" ||
      tabParam === "exchange" ||
      tabParam === "notifications" ||
      tabParam === "corridors"
    ) {
      return tabParam;
    }
    return isAdmin || isFinanceManager ? "company" : isManager ? "corridors" : "notifications";
  });

  React.useEffect(() => {
    if (
      tabParam === "company" ||
      tabParam === "exchange" ||
      tabParam === "notifications" ||
      tabParam === "corridors"
    ) {
      setSettingsTab(tabParam);
    }
  }, [tabParam]);

  // ==========================================
  // SECTION 1: Company & Invoice Settings
  // ==========================================
  const canManageCompany = isAdmin || isFinanceManager;
  const {
    data: companySettings,
    isLoading: isLoadingCompany,
    refetch: refetchCompany,
  } = useQuery({
    queryKey: ["company_settings"],
    queryFn: () => getCompanySettingsV2(),
    enabled: canManageCompany,
  });

  const { data: timeZoneData } = useQuery({
    queryKey: ["server_time_zone"],
    queryFn: () => getTimeZoneV2(),
  });

  const [companyForm, setCompanyForm] = React.useState<Record<string, any>>({});
  const [selectedTimeZone, setSelectedTimeZone] = React.useState<string>("");
  const [logoUploading, setLogoUploading] = React.useState(false);
  const [stampUploading, setStampUploading] = React.useState(false);

  React.useEffect(() => {
    if (companySettings) setCompanyForm(companySettings);
  }, [companySettings]);

  React.useEffect(() => {
    if (timeZoneData?.time_zone) setSelectedTimeZone(timeZoneData.time_zone);
  }, [timeZoneData]);

  const saveCompanyMutation = useMutation({
    mutationFn: async (data: Record<string, any>) => {
      return await updateCompanySettingsV2(data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["company_settings"] });
      toast.success("Company Settings Saved", {
        description: "Official identity and banking credentials updated successfully.",
      });
    },
    onError: (err: any) => {
      toast.error("Save Failed", {
        description: formatCleanErrorMessage(err) || "Failed to update company settings.",
      });
    },
  });

  const tzMutation = useMutation({
    mutationFn: async (tz: string) => setTimeZoneV2(tz),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["server_time_zone"] });
      toast.success("Time Zone Updated");
    },
    onError: (err: any) => {
      toast.error("Time Zone Update Failed", {
        description: formatCleanErrorMessage(err) || "Failed to set server time zone.",
      });
    },
  });

  const handleUploadImage = async (e: React.ChangeEvent<HTMLInputElement>, kind: "logo" | "stamp") => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 20 * 1024 * 1024) {
      toast.error("File Too Large", { description: "Images must be 20 MB or smaller." });
      return;
    }

    if (kind === "logo") setLogoUploading(true);
    else setStampUploading(true);

    try {
      await setCompanyImageV2(file, kind);
      queryClient.invalidateQueries({ queryKey: ["company_settings"] });
      toast.success(`${kind === "logo" ? "Logo" : "Stamp"} Uploaded`);
    } catch (err: any) {
      toast.error("Upload Failed", {
        description: formatCleanErrorMessage(err) || `Failed to upload ${kind}.`,
      });
    } finally {
      if (kind === "logo") setLogoUploading(false);
      else setStampUploading(false);
      e.target.value = "";
    }
  };

  const handleRemoveImage = async (kind: "logo" | "stamp") => {
    try {
      if (kind === "logo") {
        await updateCompanySettingsV2({ logo: "" });
      } else {
        await updateCompanySettingsV2({ stamp_image: "" });
      }
      queryClient.invalidateQueries({ queryKey: ["company_settings"] });
      toast.success(`${kind === "logo" ? "Logo" : "Stamp"} Removed`);
    } catch (err: any) {
      toast.error("Removal Failed", {
        description: formatCleanErrorMessage(err) || `Failed to remove ${kind}.`,
      });
    }
  };

  // ==========================================
  // SECTION 2: Exchange Rates & Money Settings
  // ==========================================
  const canManageExchange = isAdmin || isFinanceManager;
  const {
    data: fxSettings,
    isLoading: isLoadingFx,
    refetch: refetchFx,
  } = useQuery({
    queryKey: ["v2_exchange_rate_settings"],
    queryFn: () => getExchangeRateSettingsV2(),
    enabled: canManageExchange && settingsTab === "exchange",
  });

  const { data: moneySettings } = useQuery({
    queryKey: ["v2_money_settings"],
    queryFn: () => getMoneySettingsV2(),
    enabled: canManageExchange && settingsTab === "exchange",
  });

  const [convertToBirr, setConvertToBirr] = React.useState(false);
  const [fxMode, setFxMode] = React.useState<"Global" | "Custom">("Global");
  const [fetchInterval, setFetchInterval] = React.useState("Daily");
  const [customCurrency, setCustomCurrency] = React.useState<"SAR" | "KWD" | "USD" | "AED" | "QAR">("SAR");
  const [customRate, setCustomRate] = React.useState<number | "">("");
  const [isFetchingFxNow, setIsFetchingFxNow] = React.useState(false);
  const [isSavingCustomRate, setIsSavingCustomRate] = React.useState(false);

  React.useEffect(() => {
    if (fxSettings) {
      setConvertToBirr(Boolean(fxSettings.convert_to_birr));
      setFxMode((fxSettings.mode as any) || "Global");
      setFetchInterval(fxSettings.fetch_interval || "Daily");
    }
  }, [fxSettings]);

  const saveFxMutation = useMutation({
    mutationFn: async () => {
      return await updateExchangeRateSettingsV2({
        convert_to_birr: convertToBirr,
        mode: fxMode,
        fetch_interval: fetchInterval,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["v2_exchange_rate_settings"] });
      queryClient.invalidateQueries({ queryKey: ["v2_money_settings"] });
      toast.success("Exchange Settings Saved");
    },
    onError: (err: any) => {
      toast.error("Save Failed", {
        description: formatCleanErrorMessage(err) || "Failed to update exchange rate settings.",
      });
    },
  });

  const handleFetchFxNow = async () => {
    setIsFetchingFxNow(true);
    try {
      const res = await fetchFxRatesNowV2();
      toast.success("Rates Fetched", {
        description: `Successfully fetched ${res.count || Object.keys(res.recorded || {}).length} currency rates.`,
      });
      queryClient.invalidateQueries({ queryKey: ["v2_exchange_rate_settings"] });
    } catch (err: any) {
      toast.error("Fetch Failed", {
        description: formatCleanErrorMessage(err) || "Failed to fetch live FX rates.",
      });
    } finally {
      setIsFetchingFxNow(false);
    }
  };

  const handleSetCustomRate = async () => {
    if (customRate === "" || Number(customRate) <= 0) {
      toast.error("Invalid Rate", { description: "Please enter a valid positive exchange rate." });
      return;
    }
    setIsSavingCustomRate(true);
    try {
      await setFxRateV2(customCurrency, Number(customRate));
      toast.success(`Rate Saved`, {
        description: `1 ${customCurrency} = ${customRate} ETB recorded.`,
      });
      setCustomRate("");
      queryClient.invalidateQueries({ queryKey: ["v2_exchange_rate_settings"] });
    } catch (err: any) {
      toast.error("Rate Save Failed", {
        description: formatCleanErrorMessage(err) || "Backend rejected rate update.",
      });
    } finally {
      setIsSavingCustomRate(false);
    }
  };

  // ==========================================
  // SECTION 4: Notifications (Admin)
  // ==========================================
  const {
    data: notifSettings,
    isLoading: isLoadingNotifs,
    refetch: refetchNotifs,
  } = useQuery({
    queryKey: ["v2_notification_settings"],
    queryFn: () => getNotificationSettingsV2(),
    enabled: isAdmin && settingsTab === "notifications",
  });

  const [notifForm, setNotifForm] = React.useState<{
    vapid_claims_email: string;
    whatsapp_phone_number_id: string;
    whatsapp_access_token: string;
    contract_age_threshold_days: number;
    passport_expiry_reminders_enabled: boolean;
    passport_expiry_reminder_days: string;
    passport_expiry_reminder_roles: string;
    contract_end_reminders_enabled: boolean;
    contract_end_reminder_days: string;
    contract_end_reminder_roles: string;
  }>({
    vapid_claims_email: "",
    whatsapp_phone_number_id: "",
    whatsapp_access_token: "",
    contract_age_threshold_days: 30,
    passport_expiry_reminders_enabled: false,
    passport_expiry_reminder_days: "180,90,60,30",
    passport_expiry_reminder_roles: "",
    contract_end_reminders_enabled: false,
    contract_end_reminder_days: "60,30,7",
    contract_end_reminder_roles: "",
  });

  const [isRegeneratingVapid, setIsRegeneratingVapid] = React.useState(false);
  const [isSendingTestPush, setIsSendingTestPush] = React.useState(false);
  const [isVapidWarningOpen, setIsVapidWarningOpen] = React.useState(false);

  React.useEffect(() => {
    if (notifSettings) {
      const toRoleText = (val: unknown) =>
        Array.isArray(val) ? val.join(", ") : String(val || "");
      setNotifForm({
        vapid_claims_email: notifSettings.vapid_claims_email || "",
        whatsapp_phone_number_id: notifSettings.whatsapp_phone_number_id || "",
        whatsapp_access_token: "",
        contract_age_threshold_days: notifSettings.contract_age_threshold_days || 30,
        passport_expiry_reminders_enabled: Boolean(
          Number(notifSettings.passport_expiry_reminders_enabled ?? 0)
        ),
        passport_expiry_reminder_days:
          String(notifSettings.passport_expiry_reminder_days ?? "180,90,60,30"),
        passport_expiry_reminder_roles: toRoleText(
          notifSettings.passport_expiry_reminder_roles
        ),
        contract_end_reminders_enabled: Boolean(
          Number(notifSettings.contract_end_reminders_enabled ?? 0)
        ),
        contract_end_reminder_days:
          String(notifSettings.contract_end_reminder_days ?? "60,30,7"),
        contract_end_reminder_roles: toRoleText(
          notifSettings.contract_end_reminder_roles
        ),
      });
    }
  }, [notifSettings]);

  const saveNotifMutation = useMutation({
    mutationFn: async () => {
      if (notifForm.contract_age_threshold_days < 1) {
        throw new Error("Contract age threshold must be at least 1 day.");
      }
      const formatRolesPayload = (raw: string, original: unknown) => {
        const trimmed = raw.trim();
        if (Array.isArray(original)) {
          return trimmed
            ? trimmed.split(",").map((s) => s.trim()).filter(Boolean)
            : [];
        }
        return trimmed;
      };
      const payload: any = {
        vapid_claims_email: notifForm.vapid_claims_email,
        whatsapp_phone_number_id: notifForm.whatsapp_phone_number_id,
        contract_age_threshold_days: notifForm.contract_age_threshold_days,
        passport_expiry_reminders_enabled: notifForm.passport_expiry_reminders_enabled ? 1 : 0,
        passport_expiry_reminder_days: notifForm.passport_expiry_reminder_days.trim(),
        passport_expiry_reminder_roles: formatRolesPayload(
          notifForm.passport_expiry_reminder_roles,
          notifSettings?.passport_expiry_reminder_roles
        ),
        contract_end_reminders_enabled: notifForm.contract_end_reminders_enabled ? 1 : 0,
        contract_end_reminder_days: notifForm.contract_end_reminder_days.trim(),
        contract_end_reminder_roles: formatRolesPayload(
          notifForm.contract_end_reminder_roles,
          notifSettings?.contract_end_reminder_roles
        ),
      };
      if (notifForm.whatsapp_access_token && notifForm.whatsapp_access_token.trim()) {
        payload.whatsapp_access_token = notifForm.whatsapp_access_token.trim();
      }
      return await updateNotificationSettingsV2(payload);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["v2_notification_settings"] });
      queryClient.invalidateQueries({ queryKey: ["v2_reminder_settings"] });
      toast.success("Notification Settings Saved");
    },
    onError: (err: any) => {
      toast.error("Save Failed", {
        description: formatCleanErrorMessage(err) || "Failed to update notification settings.",
      });
    },
  });

  const handleRegenerateVapid = async () => {
    setIsRegeneratingVapid(true);
    setIsVapidWarningOpen(false);
    try {
      const res = await regenerateVapidKeysV2();
      toast.success("VAPID Keys Regenerated", {
        description: res.message || "New web push keypair generated. Browsers must resubscribe.",
      });
      queryClient.invalidateQueries({ queryKey: ["v2_notification_settings"] });
    } catch (err: any) {
      toast.error("Regeneration Failed", {
        description: formatCleanErrorMessage(err) || "Failed to regenerate VAPID keys.",
      });
    } finally {
      setIsRegeneratingVapid(false);
    }
  };

  const handleSendTestPush = async () => {
    setIsSendingTestPush(true);
    try {
      const res = await sendTestPushV2();
      if (res?.error || res?.status === "failed" || res?.status === "no_subscriptions") {
        toast.error("Test Push Not Delivered", {
          description: res.error || `Push delivery returned status: ${res.status || "failed"}.`,
        });
      } else {
        toast.success("Test Push Dispatched", {
          description: `Test notification dispatched (status: ${res.status || "sent"}).`,
        });
      }
    } catch (err: any) {
      toast.error("Test Push Failed", {
        description: formatCleanErrorMessage(err) || "Failed to dispatch test push.",
      });
    } finally {
      setIsSendingTestPush(false);
    }
  };

  // ==========================================
  // SECTION 4: Corridor Fees (Manager & Admin)
  // ==========================================
  const canManageCorridors = isAdmin || isManager;
  const canViewCorridors = canManageCorridors || isFinanceManager;
  const {
    data: corridors = [],
    isLoading: isLoadingCorridors,
    refetch: refetchCorridors,
  } = useQuery({
    queryKey: ["v2_corridors_settings"],
    queryFn: () => listCorridorsV2(),
    enabled: canViewCorridors && settingsTab === "corridors",
  });

  const [selectedCorridorCountry, setSelectedCorridorCountry] = React.useState<string>("Saudi Arabia");
  const [activeCorridorFees, setActiveCorridorFees] = React.useState<V2CorridorFeeItem[]>([]);

  // Authoritative corridor clearance steps fetched dynamically using corridor_engine.get_corridor_steps
  const {
    data: corridorSteps = [],
    isLoading: isLoadingSteps,
    isError: isStepsError,
    error: stepsError,
    refetch: refetchSteps,
  } = useQuery({
    queryKey: ["v2_corridor_steps", selectedCorridorCountry],
    queryFn: () => getCorridorStepsV2(selectedCorridorCountry),
    enabled: canViewCorridors && settingsTab === "corridors" && !!selectedCorridorCountry,
  });

  // Dynamic available corridor countries: baseline registered corridors + backend configured
  const availableCorridorCountries = React.useMemo(() => {
    const set = new Set<string>();
    REGISTERED_WORKFLOW_COUNTRIES.forEach((c) => set.add(c));
    corridors.forEach((c) => {
      if (c.destination_country) set.add(c.destination_country);
    });
    return Array.from(set);
  }, [corridors]);

  const activeCorridor = React.useMemo(() => {
    return corridors.find((c) => c.destination_country === selectedCorridorCountry);
  }, [corridors, selectedCorridorCountry]);

  // Synchronize active fees when switching countries so stale fees never leak between corridors
  React.useEffect(() => {
    if (activeCorridor?.fees && Array.isArray(activeCorridor.fees)) {
      setActiveCorridorFees([...activeCorridor.fees]);
    } else {
      setActiveCorridorFees([]);
    }
  }, [activeCorridor, selectedCorridorCountry]);

  // Allowed fee types per corridor (Registration Fee strictly excluded)
  const allowedFeeTypes = React.useMemo(() => {
    if (activeCorridor?.allowed_fee_types && activeCorridor.allowed_fee_types.length > 0) {
      return activeCorridor.allowed_fee_types.filter((t) => t !== "Registration Fee");
    }
    if (selectedCorridorCountry === "Kuwait") {
      return [
        "Kuwait LMIS Fee",
        "Police Ashara Fee",
        "Telesign Fee",
        "Kuwait Embassy Fee",
        "Medical Fee",
        "Ticket Fee",
      ];
    }
    return [
      "LMIS Fee",
      "Taeshir Fee",
      "Injaz Fee",
      "Wakala Fee",
      "Embassy Fee",
      "Medical Fee",
      "Fingerprint Fee",
      "Ticket Fee",
    ];
  }, [activeCorridor, selectedCorridorCountry]);

  const allowedCurrencies = React.useMemo(() => {
    if (activeCorridor?.allowed_currencies && activeCorridor.allowed_currencies.length > 0) {
      return activeCorridor.allowed_currencies;
    }
    return selectedCorridorCountry === "Kuwait"
      ? ["KWD", "ETB", "USD"]
      : ["SAR", "ETB", "USD"];
  }, [activeCorridor, selectedCorridorCountry]);

  const isCorridorBusy = isLoadingCorridors || isLoadingSteps || isStepsError || corridorSteps.length === 0;

  const saveCorridorFeesMutation = useMutation({
    mutationFn: async () => {
      if (!selectedCorridorCountry) return;
      return await updateCorridorFeesV2(selectedCorridorCountry, activeCorridorFees);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["v2_corridors_settings"] });
      toast.success("Corridor Fee Schedule Saved", {
        description: `Fee schedule for ${selectedCorridorCountry} updated successfully.`,
      });
    },
    onError: (err: any) => {
      toast.error("Fee Schedule Save Failed", {
        description: formatCleanErrorMessage(err) || "Failed to update corridor fee schedule.",
      });
    },
  });

  const validateFees = (): string | null => {
    if (!corridorSteps || corridorSteps.length === 0) {
      return `Cannot save fee schedule: No clearance steps are loaded for ${selectedCorridorCountry}.`;
    }
    const validSteps = new Set(corridorSteps.map((s) => s.step_type));
    for (let i = 0; i < activeCorridorFees.length; i++) {
      const f = activeCorridorFees[i];
      const row = i + 1;
      if (!f.fee_type || !f.fee_type.trim()) {
        return `Fee row #${row}: Fee Type is required.`;
      }
      if (f.fee_type === "Registration Fee") {
        return `Fee row #${row}: Registration Fee is obsolete and cannot be configured as a corridor auto-expense. Registration income is logged via Finance.`;
      }
      if (!f.step_type || !validSteps.has(f.step_type)) {
        return `Fee row #${row}: Invalid Triggering Clearance Step "${f.step_type || "None"}". Must be one of the loaded steps for ${selectedCorridorCountry}: ${Array.from(validSteps).join(", ")}.`;
      }
      if (typeof f.amount !== "number" || isNaN(f.amount) || f.amount <= 0) {
        return `Fee row #${row}: Please enter a valid fee amount greater than 0.`;
      }
      if (!f.currency || !["ETB", "SAR", "KWD", "USD"].includes(f.currency)) {
        return `Fee row #${row}: Please select a valid currency (ETB, SAR, KWD, USD).`;
      }
    }
    return null;
  };

  const handleSaveCorridorFees = () => {
    const validationError = validateFees();
    if (validationError) {
      toast.error("Validation Error", { description: validationError });
      return;
    }
    saveCorridorFeesMutation.mutate();
  };

  const handleAddCorridorFeeRow = () => {
    if (!corridorSteps || corridorSteps.length === 0) return;
    const defaultStep = corridorSteps[0].step_type;
    const defaultFeeType = allowedFeeTypes[0] || "LMIS Fee";
    const defaultCurrency = allowedCurrencies[0] || "ETB";
    setActiveCorridorFees((prev) => [
      ...prev,
      {
        fee_type: defaultFeeType,
        step_type: defaultStep,
        amount: 0,
        currency: defaultCurrency,
      },
    ]);
  };

  const handleRemoveCorridorFeeRow = (idx: number) => {
    setActiveCorridorFees((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleUpdateCorridorFeeRow = (idx: number, updates: Partial<V2CorridorFeeItem>) => {
    setActiveCorridorFees((prev) => prev.map((item, i) => (i === idx ? { ...item, ...updates } : item)));
  };

  return (
    <div className="container mx-auto px-4 py-4 max-w-7xl space-y-4">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 border-b border-slate-200 dark:border-zinc-800 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <div className="p-2 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 rounded-lg">
              <Settings className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-950 dark:text-white">
                Agency Settings &amp; System Configuration
              </h1>
              <p className="text-xs text-slate-600 dark:text-zinc-400">
                Configure corporate identity, currency exchange rates, push notifications, and corridor fee schedules.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Main Settings Navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-zinc-800/60 border border-slate-200 dark:border-zinc-700 w-fit overflow-x-auto max-w-full">
        {canManageCompany && (
          <button
            type="button"
            onClick={() => setSettingsTab("company")}
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap",
              settingsTab === "company"
                ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm font-bold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900"
            )}
          >
            <Building2 className="h-3.5 w-3.5 text-emerald-600" />
            <span>Company &amp; Invoice</span>
          </button>
        )}

        {canViewCorridors && (
          <button
            type="button"
            onClick={() => setSettingsTab("corridors")}
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap",
              settingsTab === "corridors"
                ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm font-bold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900"
            )}
          >
            <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
            <span>Corridor Fees</span>
          </button>
        )}

        {canManageExchange && (
          <button
            type="button"
            onClick={() => setSettingsTab("exchange")}
            className={cn(
              "flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap",
              settingsTab === "exchange"
                ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm font-bold"
                : "text-slate-600 dark:text-zinc-400 hover:text-slate-900"
            )}
          >
            <Coins className="h-3.5 w-3.5 text-amber-600" />
            <span>Exchange Rates</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setSettingsTab("notifications")}
          className={cn(
            "flex items-center gap-2 px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap",
            settingsTab === "notifications"
              ? "bg-white dark:bg-zinc-900 text-slate-900 dark:text-white shadow-sm font-bold"
              : "text-slate-600 dark:text-zinc-400 hover:text-slate-900"
          )}
        >
          <Bell className="h-3.5 w-3.5 text-purple-600" />
          <span>Notifications</span>
        </button>
      </div>

      {/* ==========================================
          TAB 1: COMPANY & INVOICE SETTINGS
          ========================================== */}
      {settingsTab === "company" && canManageCompany && (
        <div className="space-y-6">
          <Card className="border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900">
            <CardHeader className="pb-3 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                    <Building2 className="h-4 w-4 text-emerald-600" />
                    Company Identity & Official Details
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Printed on official invoices, clearance summaries, and PDF reports.
                  </CardDescription>
                </div>
                {!isReadOnlyUser && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={saveCompanyMutation.isPending}
                    onClick={() => saveCompanyMutation.mutate(companyForm)}
                    className="h-8 text-xs bg-emerald-900 hover:bg-emerald-950 text-white font-semibold"
                  >
                    {saveCompanyMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                    Save Company Details
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="pt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Agency Name *</Label>
                <Input
                  value={companyForm.agency_name || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, agency_name: e.target.value })}
                  placeholder="e.g. Al Rawnaq Travel Agency"
                  className="h-8 text-xs font-semibold"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Phone Number</Label>
                <Input
                  value={companyForm.agency_phone || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, agency_phone: e.target.value })}
                  placeholder="+251 11 123 4567"
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Official Email</Label>
                <Input
                  value={companyForm.agency_email || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, agency_email: e.target.value })}
                  placeholder="info@agency.com"
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1 md:col-span-3">
                <Label className="text-xs font-semibold">Physical Address</Label>
                <Input
                  value={companyForm.agency_address || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, agency_address: e.target.value })}
                  placeholder="Bole Sub-City, Addis Ababa, Ethiopia"
                  className="h-8 text-xs"
                />
              </div>
            </CardContent>
          </Card>

          {/* Banking Details */}
          <Card className="border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900">
            <CardHeader className="pb-3 border-b border-slate-100 dark:border-zinc-800">
              <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                <CreditCard className="h-4 w-4 text-emerald-600" />
                Issuing Agency Banking Information
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Bank Name</Label>
                <Input
                  value={companyForm.bank_name || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, bank_name: e.target.value })}
                  placeholder="Commercial Bank of Ethiopia"
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Account Name</Label>
                <Input
                  value={companyForm.account_name || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, account_name: e.target.value })}
                  placeholder="Agency Corporate Account"
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Account Number</Label>
                <Input
                  value={companyForm.account_number || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, account_number: e.target.value })}
                  placeholder="1000123456789"
                  className="h-8 text-xs font-mono"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">SWIFT Code</Label>
                <Input
                  value={companyForm.swift_code || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, swift_code: e.target.value })}
                  placeholder="CBETETAA"
                  className="h-8 text-xs font-mono"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Bank Phone</Label>
                <Input
                  value={companyForm.bank_phone || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, bank_phone: e.target.value })}
                  placeholder="+251 11 551 5004"
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1">
                <Label className="text-xs font-semibold">Bank Email</Label>
                <Input
                  value={companyForm.bank_email || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, bank_email: e.target.value })}
                  placeholder="cbe@cbe.com.et"
                  className="h-8 text-xs"
                />
              </div>

              <div className="space-y-1 md:col-span-3">
                <Label className="text-xs font-semibold">Bank Branch Address</Label>
                <Input
                  value={companyForm.bank_address || ""}
                  onChange={(e) => setCompanyForm({ ...companyForm, bank_address: e.target.value })}
                  placeholder="Main Branch, Churchill Avenue, Addis Ababa"
                  className="h-8 text-xs"
                />
              </div>
            </CardContent>
          </Card>

          {/* Logo & Stamp Graphics */}
          <Card className="border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900">
            <CardHeader className="pb-3 border-b border-slate-100 dark:border-zinc-800">
              <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                <ImageIcon className="h-4 w-4 text-emerald-600" />
                Official Logo & Seal Stamp
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4 grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Logo */}
              <div className="space-y-3 p-4 bg-slate-50 dark:bg-zinc-800/40 rounded-lg border border-slate-200 dark:border-zinc-700">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">Agency Logo</span>
                  {companySettings?.logo && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveImage("logo")}
                      className="h-6 text-[11px] text-rose-600 hover:text-rose-700"
                    >
                      <Trash2 className="h-3 w-3 mr-1" />
                      Remove
                    </Button>
                  )}
                </div>
                {companySettings?.logo ? (
                  <div className="p-3 bg-white dark:bg-zinc-900 rounded border border-slate-200 dark:border-zinc-700 flex items-center justify-center h-28">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={getFileDownloadUrl(companySettings.logo)} alt="Agency Logo" className="max-h-24 max-w-full object-contain" />
                  </div>
                ) : (
                  <div className="h-28 border-2 border-dashed border-slate-200 dark:border-zinc-700 rounded flex items-center justify-center text-xs text-slate-400">
                    No logo uploaded
                  </div>
                )}
                {!isReadOnlyUser && (
                  <label className="block">
                    <span className="sr-only">Upload logo</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => handleUploadImage(e, "logo")}
                      disabled={logoUploading}
                      className="block w-full text-xs text-slate-500 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-emerald-50 file:text-emerald-800 hover:file:bg-emerald-100 cursor-pointer"
                    />
                  </label>
                )}
              </div>

              {/* Stamp */}
              <div className="space-y-3 p-4 bg-slate-50 dark:bg-zinc-800/40 rounded-lg border border-slate-200 dark:border-zinc-700">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">Official Seal Stamp</span>
                  {companySettings?.stamp_image && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => handleRemoveImage("stamp")}
                      className="h-6 text-[11px] text-rose-600 hover:text-rose-700"
                    >
                      <Trash2 className="h-3 w-3 mr-1" />
                      Remove
                    </Button>
                  )}
                </div>
                {companySettings?.stamp_image ? (
                  <div className="p-3 bg-white dark:bg-zinc-900 rounded border border-slate-200 dark:border-zinc-700 flex items-center justify-center h-28">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={getFileDownloadUrl(companySettings.stamp_image)} alt="Official Stamp" className="max-h-24 max-w-full object-contain" />
                  </div>
                ) : (
                  <div className="h-28 border-2 border-dashed border-slate-200 dark:border-zinc-700 rounded flex items-center justify-center text-xs text-slate-400">
                    No stamp uploaded
                  </div>
                )}
                {!isReadOnlyUser && (
                  <label className="block">
                    <span className="sr-only">Upload stamp</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={(e) => handleUploadImage(e, "stamp")}
                      disabled={stampUploading}
                      className="block w-full text-xs text-slate-500 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border-0 file:text-xs file:font-semibold file:bg-emerald-50 file:text-emerald-800 hover:file:bg-emerald-100 cursor-pointer"
                    />
                  </label>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* ==========================================
          TAB 2: EXCHANGE RATES & CURRENCIES
          ========================================== */}
      {settingsTab === "exchange" && canManageExchange && (
        <div className="space-y-6">
          <Card className="border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900">
            <CardHeader className="pb-3 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                    <Coins className="h-4 w-4 text-amber-600" />
                    Currency Conversion & Exchange Rate Configuration
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Controls whether foreign currencies (SAR, USD, KWD, AED, QAR) are converted to Ethiopian Birr (ETB).
                  </CardDescription>
                </div>
                {!isReadOnlyUser && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={saveFxMutation.isPending}
                    onClick={() => saveFxMutation.mutate()}
                    className="h-8 text-xs bg-emerald-900 hover:bg-emerald-950 text-white font-semibold"
                  >
                    {saveFxMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                    Save Exchange Settings
                  </Button>
                )}
              </div>
            </CardHeader>

            <CardContent className="pt-4 space-y-6">
              {/* Birr Conversion Toggle */}
              <div className="flex items-start justify-between p-4 bg-slate-50 dark:bg-zinc-800/40 rounded-lg border border-slate-200 dark:border-zinc-700">
                <div className="space-y-1">
                  <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    Enable Conversion to Ethiopian Birr (ETB)
                    <Badge variant="outline" className={cn("text-[10px]", convertToBirr ? "bg-emerald-50 text-emerald-800 border-emerald-300" : "bg-slate-100 text-slate-600")}>
                      {convertToBirr ? "Enabled" : "Disabled (Native Currencies)"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    When disabled, all financial transactions, invoices, and ledger amounts are recorded and displayed in their native transaction currencies (SAR, USD, KWD, etc.).
                  </p>
                </div>
                {!isReadOnlyUser && (
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={convertToBirr}
                      onChange={(e) => {
                        const nextVal = e.target.checked;
                        if (nextVal) {
                          toast.warning("Conversion to Birr Enabled", {
                            description: "New amounts will require exchange rates. Please ensure today's rates are configured.",
                          });
                        }
                        setConvertToBirr(nextVal);
                      }}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-800"></div>
                  </label>
                )}
              </div>

              {/* When conversion is OFF */}
              {!convertToBirr && (
                <div className="p-4 bg-slate-50 dark:bg-zinc-800/20 border border-slate-200 dark:border-zinc-800 rounded-lg text-xs text-slate-600 dark:text-zinc-400 space-y-1">
                  <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Info className="h-4 w-4 text-slate-400" />
                    Native Currency Mode Active
                  </div>
                  <p className="text-[11px]">
                    According to <code>finance_api.get_money_settings()</code>, amounts are displayed in their own currencies. Rate setting and fetching actions are disabled because the backend refuses exchange rate alterations when conversion is inactive.
                  </p>
                </div>
              )}

              {/* When conversion is ON */}
              {convertToBirr && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="space-y-1">
                      <Label className="text-xs font-semibold">FX Update Mode</Label>
                      <Select
                        value={fxMode}
                        onChange={(e) => setFxMode(e.target.value as any)}
                        className="h-8 text-xs font-medium"
                      >
                        <option value="Global">Global (Automated Fetching)</option>
                        <option value="Custom">Custom (Manual Staff Rate Setting)</option>
                      </Select>
                    </div>

                    <div className="space-y-1">
                      <Label className="text-xs font-semibold">Fetch Interval</Label>
                      <Select
                        value={fetchInterval}
                        onChange={(e) => setFetchInterval(e.target.value)}
                        className="h-8 text-xs font-medium"
                      >
                        <option value="Daily">Daily</option>
                        <option value="Hourly">Hourly</option>
                        <option value="Manual">Manual Only</option>
                      </Select>
                    </div>
                  </div>

                  {fxMode === "Global" && (
                    <div className="p-4 bg-slate-50 dark:bg-zinc-800/40 rounded-lg border border-slate-200 dark:border-zinc-700 flex items-center justify-between">
                      <div>
                        <div className="text-xs font-bold text-slate-900 dark:text-white">Fetch Live Global Rates</div>
                        <div className="text-[11px] text-slate-500">
                          Last fetched at: <strong>{fxSettings?.last_fetched_at || "Never"}</strong>
                        </div>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        disabled={isFetchingFxNow || isReadOnlyUser}
                        onClick={handleFetchFxNow}
                        className="h-8 text-xs bg-emerald-900 hover:bg-emerald-950 text-white font-semibold"
                      >
                        {isFetchingFxNow ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <RefreshCw className="h-3.5 w-3.5 mr-1.5" />}
                        Fetch FX Rates Now
                      </Button>
                    </div>
                  )}

                  {fxMode === "Custom" && (
                    <div className="p-4 bg-slate-50 dark:bg-zinc-800/40 rounded-lg border border-slate-200 dark:border-zinc-700 space-y-3">
                      <div className="text-xs font-bold text-slate-900 dark:text-white">Set Custom Exchange Rate to Birr</div>
                      <div className="flex flex-wrap items-center gap-3">
                        <div className="w-44">
                          <Select
                            value={customCurrency}
                            onChange={(e) => setCustomCurrency(e.target.value as any)}
                            className="h-8 text-xs font-semibold"
                          >
                            <option value="SAR">SAR (Saudi Riyal)</option>
                            <option value="USD">USD (US Dollar)</option>
                            <option value="KWD">KWD (Kuwaiti Dinar)</option>
                            <option value="AED">AED (UAE Dirham)</option>
                            <option value="QAR">QAR (Qatari Riyal)</option>
                          </Select>
                        </div>
                        <Input
                          type="number"
                          step="0.0001"
                          placeholder="Rate to Birr (e.g. 32.50)"
                          value={customRate}
                          onChange={(e) => setCustomRate(e.target.value === "" ? "" : parseFloat(e.target.value) || 0)}
                          className="h-8 text-xs w-48 font-bold"
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={isSavingCustomRate || isReadOnlyUser}
                          onClick={handleSetCustomRate}
                          className="h-8 text-xs bg-emerald-900 hover:bg-emerald-950 text-white font-semibold"
                        >
                          {isSavingCustomRate ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Check className="h-3.5 w-3.5 mr-1.5" />}
                          Record Rate
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* ==========================================
          TAB 4: NOTIFICATIONS & REMINDER PREFERENCES
          ========================================== */}
      {settingsTab === "notifications" && (
        <div className="space-y-6">
          {/* Honest Personal Preferences Scope Card (All Signed-In Staff) */}
          <Card className="border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900">
            <CardHeader className="pb-3 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                    <Bell className="h-4 w-4 text-purple-600" />
                    Personal Notification Intervals (Per-User Override)
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Individual day-interval preferences per logged-in staff user.
                  </CardDescription>
                </div>
                <Link href="/notifications">
                  <Button type="button" variant="outline" size="sm" className="h-8 text-xs">
                    <ExternalLink className="h-3.5 w-3.5 mr-1.5" />
                    Open Notifications Center
                  </Button>
                </Link>
              </div>
            </CardHeader>
            <CardContent className="pt-4">
              <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 text-xs text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
                <Info className="h-4 w-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    Per-user reminder interval overrides are not yet supported by the backend API.
                  </p>
                  <p className="text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
                    {isAdmin
                      ? "Changes made below in Global Organization Reminder Schedule (Admin Only) apply organization-wide to all recipients."
                      : "Organization-wide notification trigger days are currently managed globally by System Admin. To avoid saving misleading fake preferences, personal interval controls remain disabled until the backend exposes per-user reminder endpoints."}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>

          {isAdmin && (
            <>
              <Card className="border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900">
            <CardHeader className="pb-3 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                    <Bell className="h-4 w-4 text-purple-600" />
                    Web Push & WhatsApp Notification Settings
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Configure VAPID web push keys for operational staff and WhatsApp gateway for foreign agency alerts.
                  </CardDescription>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={isSendingTestPush}
                    onClick={handleSendTestPush}
                    className="h-8 text-xs border-purple-300 text-purple-800 dark:border-purple-800 dark:text-purple-300 hover:bg-purple-50"
                  >
                    {isSendingTestPush ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Send className="h-3.5 w-3.5 mr-1.5" />}
                    Send Test Push
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={saveNotifMutation.isPending}
                    onClick={() => saveNotifMutation.mutate()}
                    className="h-8 text-xs bg-emerald-900 hover:bg-emerald-950 text-white font-semibold"
                  >
                    {saveNotifMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" /> : <Save className="h-3.5 w-3.5 mr-1.5" />}
                    Save Notification Settings
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1 md:col-span-2">
                  <Label className="text-xs font-semibold">Active VAPID Public Key</Label>
                  <Input
                    readOnly
                    value={notifSettings?.vapid_public_key || "Loading..."}
                    className="h-8 text-xs font-mono bg-slate-50 dark:bg-zinc-800/50 cursor-text"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">VAPID Claims Contact Email</Label>
                  <Input
                    type="email"
                    value={notifForm.vapid_claims_email}
                    onChange={(e) => setNotifForm({ ...notifForm, vapid_claims_email: e.target.value })}
                    placeholder="admin@agency.com"
                    className="h-8 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Contract Age Alert Threshold (Days)</Label>
                  <Input
                    type="number"
                    min={1}
                    value={notifForm.contract_age_threshold_days}
                    onChange={(e) => setNotifForm({ ...notifForm, contract_age_threshold_days: parseInt(e.target.value, 10) || 1 })}
                    className="h-8 text-xs"
                  />
                  <p className="text-[10px] text-slate-400">Alerts staff when a contract exceeds this age without clearance progression.</p>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs font-semibold">WhatsApp Phone Number ID</Label>
                  <Input
                    value={notifForm.whatsapp_phone_number_id}
                    onChange={(e) => setNotifForm({ ...notifForm, whatsapp_phone_number_id: e.target.value.trim() })}
                    placeholder="e.g. 109876543210"
                    className="h-8 text-xs font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-semibold">WhatsApp Access Token</Label>
                    <Badge variant="outline" className="text-[10px]">
                      {notifSettings?.whatsapp_token_set ? "Token Configured" : "Not Set"}
                    </Badge>
                  </div>
                  <Input
                    type="password"
                    value={notifForm.whatsapp_access_token}
                    onChange={(e) => setNotifForm({ ...notifForm, whatsapp_access_token: e.target.value })}
                    placeholder={notifSettings?.whatsapp_token_set ? "•••••••••••• (Leave blank to keep current token)" : "Enter WhatsApp token"}
                    className="h-8 text-xs font-mono"
                  />
                </div>
              </div>

              {/* Automated Document Expiry Reminders (Off by default) */}
              <div className="rounded-lg border border-slate-200 dark:border-[#24242c] bg-slate-50/70 dark:bg-zinc-900/40 p-4 space-y-4">
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    Document Expiry Reminders
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-zinc-400">
                    Optional automated reminders for upcoming passport expirations and contract end dates (off by default).
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* Passport Expiry Reminders */}
                  <div className="rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#141418] p-3 space-y-2.5">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <div>
                        <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 block">
                          Passport Expiry Reminders
                        </span>
                        <span className="text-[10px] text-slate-500 dark:text-zinc-400">
                          Warn staff before applicant passports expire
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        aria-label="Enable passport expiry reminders"
                        checked={notifForm.passport_expiry_reminders_enabled}
                        onChange={(e) =>
                          setNotifForm({
                            ...notifForm,
                            passport_expiry_reminders_enabled: e.target.checked,
                          })
                        }
                        className="h-4 w-4 accent-emerald-700 cursor-pointer"
                      />
                    </label>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                        Reminder Lead Days (comma-separated)
                      </Label>
                      <Input
                        value={notifForm.passport_expiry_reminder_days}
                        onChange={(e) =>
                          setNotifForm({
                            ...notifForm,
                            passport_expiry_reminder_days: e.target.value,
                          })
                        }
                        placeholder="180,90,60,30"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                        Recipient Roles (comma-separated)
                      </Label>
                      <Input
                        value={notifForm.passport_expiry_reminder_roles}
                        onChange={(e) =>
                          setNotifForm({
                            ...notifForm,
                            passport_expiry_reminder_roles: e.target.value,
                          })
                        }
                        placeholder="e.g. Admin, Manager, Ticketer"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>

                  {/* Contract End Reminders */}
                  <div className="rounded-md border border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#141418] p-3 space-y-2.5">
                    <label className="flex items-center justify-between gap-2 cursor-pointer">
                      <div>
                        <span className="text-xs font-semibold text-slate-800 dark:text-zinc-100 block">
                          Contract End Reminders
                        </span>
                        <span className="text-[10px] text-slate-500 dark:text-zinc-400">
                          Warn staff before placement contract end dates
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        aria-label="Enable contract end reminders"
                        checked={notifForm.contract_end_reminders_enabled}
                        onChange={(e) =>
                          setNotifForm({
                            ...notifForm,
                            contract_end_reminders_enabled: e.target.checked,
                          })
                        }
                        className="h-4 w-4 accent-emerald-700 cursor-pointer"
                      />
                    </label>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                        Reminder Lead Days (comma-separated)
                      </Label>
                      <Input
                        value={notifForm.contract_end_reminder_days}
                        onChange={(e) =>
                          setNotifForm({
                            ...notifForm,
                            contract_end_reminder_days: e.target.value,
                          })
                        }
                        placeholder="60,30,7"
                        className="h-8 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label className="text-[11px] font-medium text-slate-600 dark:text-zinc-400">
                        Recipient Roles (comma-separated)
                      </Label>
                      <Input
                        value={notifForm.contract_end_reminder_roles}
                        onChange={(e) =>
                          setNotifForm({
                            ...notifForm,
                            contract_end_reminder_roles: e.target.value,
                          })
                        }
                        placeholder="e.g. Admin, Manager"
                        className="h-8 text-xs"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* VAPID Regeneration Danger Zone */}
              <div className="p-4 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg flex items-center justify-between">
                <div>
                  <div className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                    <KeyRound className="h-4 w-4 text-amber-600" />
                    Regenerate VAPID Push Keypair
                  </div>
                  <div className="text-[11px] text-amber-800 dark:text-amber-300">
                    Warning: Regenerating VAPID keys will invalidate all existing browser push subscriptions. Staff will need to resubscribe.
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isRegeneratingVapid}
                  onClick={() => setIsVapidWarningOpen(true)}
                  className="h-8 text-xs border-amber-400 text-amber-900 dark:border-amber-700 dark:text-amber-200 hover:bg-amber-100"
                >
                  Regenerate Keys
                </Button>
              </div>
            </CardContent>
          </Card>

          {/* Centralized Reminder Schedule Settings (Backend Registry) */}
          <ReminderSettingsPanel isAdmin={isAdmin} />

          {/* VAPID Key Regeneration Confirmation Dialog */}
          <Dialog open={isVapidWarningOpen} onOpenChange={setIsVapidWarningOpen}>
            <DialogContent className="sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-5 w-5 text-amber-600" />
                  Confirm VAPID Key Regeneration
                </DialogTitle>
                <DialogDescription className="text-xs">
                  This will generate a brand new public/private keypair for web push notifications. Every active browser session across all staff members will be disconnected and prompted to enable push notifications again.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter className="gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setIsVapidWarningOpen(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={handleRegenerateVapid}
                  className="text-xs bg-amber-700 hover:bg-amber-800 text-white font-semibold"
                >
                  Yes, Regenerate Keypair
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
            </>
          )}
        </div>
      )}

      {/* ==========================================
          TAB 4: CORRIDOR FEES (Manager & Admin)
          ========================================== */}
      {settingsTab === "corridors" && canViewCorridors && (
        <div className="space-y-4">
          <Card className="border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900">
            <CardHeader className="py-3 px-4 border-b border-slate-100 dark:border-zinc-800">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                    <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                    Corridor Fee Schedules &amp; Automated Expenses
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500">
                    Configured corridor fees are automatically posted as Expenses to the placement ledger when the respective clearance step completes.
                  </CardDescription>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <Label htmlFor="corridor-country-select" className="text-xs font-semibold text-slate-700 dark:text-zinc-300 whitespace-nowrap">
                      Destination Corridor:
                    </Label>
                    <div className="min-w-[160px]">
                      <Select
                        id="corridor-country-select"
                        value={selectedCorridorCountry}
                        onChange={(e) => setSelectedCorridorCountry(e.target.value)}
                        disabled={isLoadingCorridors || saveCorridorFeesMutation.isPending}
                        className="h-8 text-xs font-bold"
                      >
                        {availableCorridorCountries.map((country) => (
                          <option key={country} value={country}>
                            {country}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  {canManageCorridors && !isReadOnlyUser && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={isCorridorBusy || saveCorridorFeesMutation.isPending}
                      onClick={handleSaveCorridorFees}
                      className="h-8 text-xs bg-emerald-900 hover:bg-emerald-950 text-white font-semibold shadow-xs"
                    >
                      {saveCorridorFeesMutation.isPending ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                      ) : (
                        <Save className="h-3.5 w-3.5 mr-1.5" />
                      )}
                      Save Fee Schedule
                    </Button>
                  )}
                </div>
              </div>
            </CardHeader>

            <CardContent className="pt-3 px-4 pb-4 space-y-4">
              {/* Explanatory Banner: Triggering Clearance Step & Registration Income Note */}
              <div className="p-3 bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/40 rounded-lg text-xs space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-900 dark:text-emerald-300">
                  <Info className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>How Automated Corridor Expenses Work</span>
                </div>
                <p className="text-slate-600 dark:text-zinc-400 leading-relaxed text-[11px]">
                  <strong>Triggering Clearance Step:</strong> When operational staff mark a clearance step as completed (e.g. Issued, Complete, Stamped) in the candidate&apos;s Follow-up workflow, the system automatically posts the configured fee amount as an Expense on the placement ledger.
                </p>
                <p className="text-slate-500 dark:text-zinc-400 text-[11px]">
                  <em>Note: Candidate registration receipts are recorded as Income via the general Finance ledger (&ldquo;Log Income / Expense&rdquo; &rarr; <code className="font-mono">log_stage_income</code>), not as an automated corridor expense.</em>
                </p>
              </div>

              {/* Authoritative Corridor Steps for Selected Country */}
              <div className="space-y-2">
                <Label className="text-xs font-semibold text-slate-700 dark:text-zinc-300">
                  Authoritative Corridor Steps for {selectedCorridorCountry} (Fixed Sequence)
                </Label>

                {isLoadingSteps ? (
                  <div className="flex items-center gap-2 py-2 text-xs text-slate-500">
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-600" />
                    <span>Loading workflow steps...</span>
                  </div>
                ) : isStepsError ? (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800/50 text-xs text-red-800 dark:text-red-300 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
                      <span>Unable to load workflow steps for {selectedCorridorCountry}: {formatCleanErrorMessage(stepsError)}</span>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => refetchSteps()}
                      className="h-6 text-[11px] border-red-300 hover:bg-red-100 dark:border-red-800"
                    >
                      Retry
                    </Button>
                  </div>
                ) : corridorSteps.length === 0 ? (
                  <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                    <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                    <span>No clearance steps are configured for {selectedCorridorCountry} yet. Please contact an administrator to set up workflow steps before binding fees.</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {corridorSteps.map((st, i) => (
                      <Badge
                        key={st.step_type || i}
                        variant="outline"
                        className="text-xs py-1 px-2.5 bg-slate-50 dark:bg-zinc-800/40 border-slate-300 dark:border-zinc-700 text-slate-800 dark:text-zinc-200"
                      >
                        <span className="font-mono text-emerald-600 dark:text-emerald-400 mr-1.5 font-bold">
                          #{st.sequence_order ?? (i + 1)}
                        </span>
                        {st.title || st.step_type}
                        {st.is_mandatory ? (
                          <span className="ml-1.5 text-[10px] text-slate-500 font-normal">(Mandatory)</span>
                        ) : (
                          <span className="ml-1.5 text-[10px] text-amber-600 font-normal">(Optional)</span>
                        )}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>

              {/* Editable Fee Table */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Label className="text-xs font-semibold text-slate-900 dark:text-white">
                      Auto-Expense Fee Schedule ({selectedCorridorCountry})
                    </Label>
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {activeCorridorFees.length} {activeCorridorFees.length === 1 ? "fee row" : "fee rows"}
                    </Badge>
                  </div>

                  {canManageCorridors && !isReadOnlyUser && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isCorridorBusy}
                      onClick={handleAddCorridorFeeRow}
                      className="h-7 text-xs border-emerald-300 text-emerald-800 dark:border-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      Add Fee Row
                    </Button>
                  )}
                </div>

                {activeCorridorFees.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-2">
                    No automated fees configured for {selectedCorridorCountry}. Click &ldquo;Add Fee Row&rdquo; to define step expenses.
                  </p>
                ) : (
                  <div className="overflow-x-auto border border-slate-200 dark:border-zinc-800 rounded-lg">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-slate-50 dark:bg-zinc-800/60 font-semibold text-slate-700 dark:text-zinc-300 border-b border-slate-200 dark:border-zinc-800">
                        <tr>
                          <th className="py-2 px-3">Fee Type</th>
                          <th className="py-2 px-3">Triggering Clearance Step</th>
                          <th className="py-2 px-3">Amount</th>
                          <th className="py-2 px-3">Currency</th>
                          {canManageCorridors && !isReadOnlyUser && <th className="py-2 px-3 text-right">Actions</th>}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-zinc-800">
                        {activeCorridorFees.map((fee, idx) => (
                          <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-zinc-800/40">
                            <td className="py-2 px-3">
                              <Select
                                value={fee.fee_type}
                                disabled={!canManageCorridors || isReadOnlyUser}
                                onChange={(e) => handleUpdateCorridorFeeRow(idx, { fee_type: e.target.value })}
                                className="h-7 text-xs px-2"
                              >
                                {allowedFeeTypes.map((ft) => (
                                  <option key={ft} value={ft}>
                                    {ft}
                                  </option>
                                ))}
                              </Select>
                            </td>

                            <td className="py-2 px-3">
                              <Select
                                value={fee.step_type}
                                disabled={!canManageCorridors || isReadOnlyUser || corridorSteps.length === 0}
                                onChange={(e) => handleUpdateCorridorFeeRow(idx, { step_type: e.target.value })}
                                className="h-7 text-xs px-2 font-medium"
                              >
                                {corridorSteps.map((st) => (
                                  <option key={st.step_type} value={st.step_type}>
                                    {st.title || st.step_type}
                                  </option>
                                ))}
                              </Select>
                            </td>

                            <td className="py-2 px-3">
                              <Input
                                type="number"
                                min="0"
                                step="any"
                                disabled={!canManageCorridors || isReadOnlyUser}
                                value={fee.amount || ""}
                                onChange={(e) => handleUpdateCorridorFeeRow(idx, { amount: parseFloat(e.target.value) || 0 })}
                                className="h-7 text-xs w-32 font-bold"
                              />
                            </td>

                            <td className="py-2 px-3">
                              <Select
                                value={fee.currency}
                                disabled={!canManageCorridors || isReadOnlyUser}
                                onChange={(e) => handleUpdateCorridorFeeRow(idx, { currency: e.target.value })}
                                className="h-7 text-xs px-2"
                              >
                                {allowedCurrencies.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                              </Select>
                            </td>

                            {canManageCorridors && !isReadOnlyUser && (
                              <td className="py-2 px-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveCorridorFeeRow(idx)}
                                  className="text-slate-400 hover:text-rose-600 transition-colors p-1 rounded"
                                  title="Remove fee row"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

export default function SettingsPage() {
  return (
    <React.Suspense
      fallback={
        <div className="container mx-auto px-4 py-8 max-w-7xl flex items-center gap-2 text-xs text-slate-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading settings...
        </div>
      }
    >
      <SettingsPageContent />
    </React.Suspense>
  );
}
