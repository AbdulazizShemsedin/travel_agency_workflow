"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast as sonnerToast } from "sonner";
import { useAuth } from "@/components/providers/AuthProvider";
import { ApiV2Error } from "@/lib/api/v2/client";
import { getLmisImportV2, listLmisChecksV2, listLmisImportsV2 } from "@/lib/api/v2/lmisImport";
import {
  buildLmisStatusToastPayloads,
  extractLmisStatusChangesFromImport,
  selectNewImportsToInspect,
  selectNewLmisReportTransitionsFromChecks,
  type LmisStatusToastPayload,
} from "@/lib/notifications/lmisStatusNotifications";

const LMIS_REFRESH_QUERY_KEYS = [
  "operational_workspace_v2",
  "v2_clearance_steps_queue",
  "v2_clearance_queue",
  "v2_clearance_grid",
  "applicants",
  "applicant",
  "placements",
  "placement",
  "clearance_steps_for_applicant",
  "placement_clearance_steps",
  "applicants-placement-join",
  "v2_lmis_checks",
  "operations_dashboard_snapshot",
  "v2_departures",
  "dashboard_lmis_issued_all",
  "v2_live_alerts",
  "v2_sent_notifications",
] as const;

export function dispatchLmisStatusToasts(
  payloads: LmisStatusToastPayload[],
  navigate: (href: string) => void
): void {
  for (const item of payloads) {
    const options = {
      id: item.id,
      description: item.description,
      duration: 8500,
      action: {
        label: item.actionLabel,
        onClick: () => navigate(item.actionHref),
      },
    };
    if (item.variant === "warning") {
      sonnerToast.warning(item.title, options);
    } else {
      sonnerToast.success(item.title, options);
    }
  }
}

/**
 * Polls `list_lmis_imports` lightly for authorized staff and displays one toast (or a grouped
 * summary for batches of 3+) when a newly committed import actually changes applicant LMIS status.
 */
export function LmisImportNotificationWatcher() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { user, can } = useAuth();
  const [pollingBlocked, setPollingBlocked] = React.useState(false);

  React.useEffect(() => {
    setPollingBlocked(false);
  }, [user]);

  const canWatchImports = Boolean(user) && (can("editLms") || can("viewClearances"));

  const importsQuery = useQuery({
    queryKey: ["v2_lmis_imports"],
    queryFn: async () => {
      try {
        return await listLmisImportsV2();
      } catch (err) {
        if (err instanceof ApiV2Error && (err.statusCode === 401 || err.statusCode === 403)) {
          setPollingBlocked(true);
        }
        throw err;
      }
    },
    enabled: canWatchImports && !pollingBlocked,
    refetchInterval: 30000,
    retry: false,
  });

  const checksQuery = useQuery({
    queryKey: ["v2_lmis_checks", "watcher", "checked", "all"],
    queryFn: async () => {
      try {
        return await listLmisChecksV2({
          check_status: "checked",
          issued: "all",
          include_departed: 1,
          start: 0,
          length: 100,
        });
      } catch (err) {
        if (err instanceof ApiV2Error && (err.statusCode === 401 || err.statusCode === 403)) {
          setPollingBlocked(true);
        }
        throw err;
      }
    },
    enabled: canWatchImports && !pollingBlocked,
    refetchInterval: 30000,
    staleTime: 0,
    retry: false,
  });

  // Ensure invalidations from extension (LMIS_IMPORT_COMPLETED) also inspect checks promptly
  React.useEffect(() => {
    if (!user || !canWatchImports || !checksQuery.data?.rows) return;
    const transitions = selectNewLmisReportTransitionsFromChecks(checksQuery.data.rows, user);
    if (transitions.length === 0) return;

    const payloads = buildLmisStatusToastPayloads(transitions);
    dispatchLmisStatusToasts(payloads, (href) => router.push(href));

    LMIS_REFRESH_QUERY_KEYS.forEach((key) => {
      void queryClient.invalidateQueries({ queryKey: [key] });
    });
  }, [canWatchImports, checksQuery.data, queryClient, router, user]);

  React.useEffect(() => {
    if (!user || !canWatchImports || !importsQuery.data) return;

    const unseen = selectNewImportsToInspect(importsQuery.data, user);
    if (unseen.length === 0) return;

    let cancelled = false;
    void (async () => {
      let anyStatusTransition = false;
      for (const summaryItem of unseen) {
        if (cancelled) return;
        try {
          const detail = await getLmisImportV2(summaryItem.name);
          if (cancelled) return;
          const transitions = extractLmisStatusChangesFromImport(detail);
          if (transitions.length === 0) continue;

          anyStatusTransition = true;
          const payloads = buildLmisStatusToastPayloads(transitions);
          dispatchLmisStatusToasts(payloads, (href) => router.push(href));
        } catch {
          // Non-blocking background check; ignore transient per-import fetch errors
        }
      }

      if (anyStatusTransition && !cancelled) {
        LMIS_REFRESH_QUERY_KEYS.forEach((key) => {
          void queryClient.invalidateQueries({ queryKey: [key] });
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canWatchImports, importsQuery.data, queryClient, router, user]);

  return null;
}
