import {
  getVapidPublicKeyV2,
  subscribeToPushV2,
  unsubscribeFromPushV2,
} from "@/lib/api/v2/notifications";

export type PushRegistrationStatus =
  | "unsupported"
  | "denied"
  | "default"
  | "opted_out"
  | "active"
  | "error";

export interface PushSyncOutcome {
  status: PushRegistrationStatus;
  isPushEnabled: boolean;
  permission: NotificationPermission | "unsupported";
  recovered?: boolean;
  message?: string;
}

const syncedDeviceKeys = new Set<string>();

export function clearPushSyncCache(): void {
  syncedDeviceKeys.clear();
}

export function getDeviceOptOutKey(userKey?: string | null): string {
  const norm = String(userKey || "anon").trim().toLowerCase() || "anon";
  return `push_notifications_opt_out_${norm}`;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function arrayBufferToBase64(buffer: ArrayBuffer | null): string {
  if (!buffer) return "";
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

export function uint8ArraysEqual(
  existingKey: ArrayBuffer | ArrayBufferView | null | undefined,
  expectedKey: Uint8Array
): boolean {
  if (!existingKey) return false;
  const view =
    existingKey instanceof ArrayBuffer
      ? new Uint8Array(existingKey)
      : new Uint8Array(existingKey.buffer, existingKey.byteOffset, existingKey.byteLength);
  if (view.byteLength !== expectedKey.byteLength) return false;
  for (let i = 0; i < view.byteLength; i += 1) {
    if (view[i] !== expectedKey[i]) return false;
  }
  return true;
}

export function getBlockedPermissionGuidance(): string {
  return "Desktop notifications are blocked in your browser. Click the site settings / lock icon next to the address bar, set Notifications to Allow, and reload the page.";
}

async function ensureServiceWorkerRegistration(): Promise<ServiceWorkerRegistration> {
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  if (!reg.active && navigator.serviceWorker.ready) {
    await Promise.race([
      navigator.serviceWorker.ready,
      new Promise((resolve) => setTimeout(resolve, 4000)),
    ]);
  }
  return reg;
}

/**
 * Registers `/sw.js`, checks browser notification permission cleanly, restores or
 * subscribes PushManager only when permitted (or user-initiated), verifies the VAPID
 * applicationServerKey matches the backend's current key, and associates the
 * subscription with the authenticated backend user without storing or logging secrets.
 */
export async function syncOrRecoverPushSubscription(params: {
  userKey?: string | null;
  userInitiated: boolean;
  serverSubscribed?: boolean;
}): Promise<PushSyncOutcome> {
  const { userKey, userInitiated, serverSubscribed } = params;

  if (
    typeof window === "undefined" ||
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return {
      status: "unsupported",
      isPushEnabled: false,
      permission: "unsupported",
      message: "Web Push is not supported in this browser.",
    };
  }

  let reg: ServiceWorkerRegistration;
  try {
    reg = await ensureServiceWorkerRegistration();
  } catch (err: any) {
    return {
      status: "error",
      isPushEnabled: false,
      permission: Notification.permission,
      message: err?.message || "Could not register the notification service worker.",
    };
  }

  let permission = Notification.permission;
  if (permission === "denied") {
    try {
      window.localStorage.setItem("push_notifications_enabled", "false");
    } catch {
      // Ignore storage error
    }
    return {
      status: "denied",
      isPushEnabled: false,
      permission: "denied",
      message: getBlockedPermissionGuidance(),
    };
  }

  if (permission === "default") {
    if (!userInitiated) {
      return {
        status: "default",
        isPushEnabled: false,
        permission: "default",
      };
    }
    permission = await Notification.requestPermission();
    if (permission !== "granted") {
      return {
        status: permission === "denied" ? "denied" : "default",
        isPushEnabled: false,
        permission,
        message:
          permission === "denied"
            ? getBlockedPermissionGuidance()
            : "Notification permission was not granted by your browser.",
      };
    }
  }

  const optOutKey = getDeviceOptOutKey(userKey);
  if (!userInitiated) {
    try {
      if (window.localStorage.getItem(optOutKey) === "true") {
        window.localStorage.setItem("push_notifications_enabled", "false");
        return {
          status: "opted_out",
          isPushEnabled: false,
          permission: "granted",
        };
      }
    } catch {
      // Ignore storage error
    }
  } else {
    try {
      window.localStorage.removeItem(optOutKey);
    } catch {
      // Ignore storage error
    }
  }

  try {
    const vapidKey = await getVapidPublicKeyV2();
    const expectedServerKey = urlBase64ToUint8Array(vapidKey);

    let subscription = await reg.pushManager.getSubscription();
    const keyMatches = subscription
      ? uint8ArraysEqual(subscription.options?.applicationServerKey, expectedServerKey)
      : false;
    let recovered = false;

    if (!subscription || !keyMatches) {
      if (subscription) {
        try {
          await unsubscribeFromPushV2(subscription.endpoint);
        } catch {
          // Best-effort cleanup of stale subscription before creating a new one
        }
        try {
          await subscription.unsubscribe();
        } catch {
          // Continue with fresh subscribe
        }
      }
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: expectedServerKey as any,
      });
      recovered = true;
    }

    const p256dh = arrayBufferToBase64(subscription.getKey("p256dh"));
    const auth = arrayBufferToBase64(subscription.getKey("auth"));
    const origin = window.location.origin;
    const syncId = `${String(userKey || "anon").toLowerCase()}::${origin}::${subscription.endpoint}`;

    if (userInitiated || recovered || !serverSubscribed || !syncedDeviceKeys.has(syncId)) {
      await subscribeToPushV2(subscription.endpoint, p256dh, auth);
      syncedDeviceKeys.add(syncId);
    }

    try {
      window.localStorage.setItem("push_notifications_enabled", "true");
    } catch {
      // Ignore storage error
    }

    return {
      status: "active",
      isPushEnabled: true,
      permission: "granted",
      recovered,
    };
  } catch (err: any) {
    return {
      status: "error",
      isPushEnabled: false,
      permission: Notification.permission,
      message: err?.message || "Failed to activate desktop push notifications.",
    };
  }
}

/**
 * Marks this browser/device as opted out and removes both backend and browser
 * push subscriptions cleanly without touching subscriptions on other devices.
 */
export async function unregisterDevicePushSubscription(userKey?: string | null): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(getDeviceOptOutKey(userKey), "true");
    window.localStorage.setItem("push_notifications_enabled", "false");
  } catch {
    // Ignore storage errors
  }

  for (const key of Array.from(syncedDeviceKeys)) {
    if (key.startsWith(`${String(userKey || "anon").toLowerCase()}::`)) {
      syncedDeviceKeys.delete(key);
    }
  }

  if (!("serviceWorker" in navigator)) return;
  const reg =
    (await navigator.serviceWorker.getRegistration("/sw.js")) ||
    (await navigator.serviceWorker.getRegistration());
  if (!reg?.pushManager) return;

  const sub = await reg.pushManager.getSubscription();
  if (!sub) return;

  try {
    await unsubscribeFromPushV2(sub.endpoint);
  } catch {
    // Proceed with local browser unsubscribe
  }
  await sub.unsubscribe();
}
