"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  BellRing,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  X,
  AlertTriangle,
  Info,
} from "lucide-react";
import {
  getReminderSettingsV2,
  updateReminderSettingsV2,
  validateReminderDays,
  type V2ReminderDefinition,
} from "@/lib/api/v2/settings";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

interface LocalReminderDraft {
  enabled: boolean;
  days: number[];
  roles: string[];
}

export function ReminderSettingsPanel({ isAdmin }: { isAdmin: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["v2_reminder_settings"],
    queryFn: getReminderSettingsV2,
    retry: false,
  });

  const [drafts, setDrafts] = React.useState<Record<string, LocalReminderDraft>>({});
  const [dayInputs, setDayInputs] = React.useState<Record<string, string>>({});
  const [dirtyKeys, setDirtyKeys] = React.useState<Set<string>>(new Set());

  React.useEffect(() => {
    if (!query.data?.reminders) return;
    const next: Record<string, LocalReminderDraft> = {};
    for (const r of query.data.reminders) {
      next[r.key] = {
        enabled: Boolean(Number(r.enabled ?? 0)),
        days: Array.isArray(r.days) ? [...r.days] : [],
        roles: Array.isArray(r.roles) ? [...r.roles] : [],
      };
    }
    setDrafts(next);
    setDirtyKeys(new Set());
  }, [query.data]);

  const maxDays = query.data?.max_days ?? 3650;
  const availableRoles = query.data?.roles || [];
  const definitions = query.data?.reminders || [];

  const updateDraft = (key: string, patch: Partial<LocalReminderDraft>) => {
    setDrafts((prev) => {
      const current = prev[key] || { enabled: false, days: [], roles: [] };
      return { ...prev, [key]: { ...current, ...patch } };
    });
    setDirtyKeys((prev) => new Set([...prev, key]));
  };

  const handleAddDayChip = (def: V2ReminderDefinition) => {
    const raw = (dayInputs[def.key] || "").trim();
    if (!raw) return;
    const num = Number(raw);
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      toast.error("Invalid Reminder Day", {
        description: "Reminder days must be whole numbers.",
      });
      return;
    }
    const current = drafts[def.key]?.days || [];
    if (current.includes(num)) {
      toast.info("Duplicate reminder day", {
        description: `${num} day(s) is already configured for "${def.label}".`,
      });
      setDayInputs((prev) => ({ ...prev, [def.key]: "" }));
      return;
    }
    const nextDays = [...current, num].sort((a, b) =>
      String(def.counts).toLowerCase() === "after" ? a - b : b - a
    );
    const validationError = validateReminderDays(nextDays, def.counts, maxDays);
    if (validationError) {
      toast.error("Invalid Reminder Day", { description: validationError });
      return;
    }
    updateDraft(def.key, { days: nextDays });
    setDayInputs((prev) => ({ ...prev, [def.key]: "" }));
  };

  const saveMutation = useMutation({
    mutationFn: async (keysToSave?: string[]) => {
      const targetKeys = keysToSave || Array.from(dirtyKeys);
      const payload: Record<string, { enabled?: 0 | 1; days?: number[]; roles?: string[] }> = {};
      for (const key of targetKeys) {
        const def = definitions.find((d) => d.key === key);
        const draft = drafts[key];
        if (!def || !draft) continue;
        const err = validateReminderDays(draft.days, def.counts, maxDays);
        if (err) throw new Error(`${def.label}: ${err}`);
        payload[key] = {
          enabled: draft.enabled ? 1 : 0,
          days: draft.days,
          roles: draft.roles,
        };
      }
      return updateReminderSettingsV2(payload);
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(["v2_reminder_settings"], updated);
      void queryClient.invalidateQueries({ queryKey: ["v2_notification_settings"] });
      setDirtyKeys(new Set());
      toast.success("Reminder settings updated");
    },
    onError: (err) => {
      toast.error(formatCleanErrorMessage(err));
    },
  });

  const disabledDefinitions = React.useMemo(
    () => definitions.filter((def) => !Boolean(Number(def.enabled ?? 0))),
    [definitions]
  );

  const enableAllMutation = useMutation({
    mutationFn: async () => {
      const payload: Record<string, { enabled: 1 }> = {};
      for (const def of disabledDefinitions) {
        payload[def.key] = { enabled: 1 };
      }
      if (Object.keys(payload).length === 0) {
        return getReminderSettingsV2();
      }
      await updateReminderSettingsV2(payload);
      // Verify persisted backend state by reading back
      return getReminderSettingsV2();
    },
    onSuccess: (verified) => {
      queryClient.setQueryData(["v2_reminder_settings"], verified);
      void queryClient.invalidateQueries({ queryKey: ["v2_notification_settings"] });
      toast.success("All reminder categories enabled", {
        description: "Existing trigger days and recipient roles were preserved.",
      });
    },
    onError: (err) => {
      toast.error(formatCleanErrorMessage(err));
    },
  });

  const handleResetDefault = async (def: V2ReminderDefinition) => {
    if (!isAdmin) return;
    try {
      const updated = await updateReminderSettingsV2({
        [def.key]: {
          enabled: Number(def.default_enabled) ? 1 : 0,
          days: [],
          roles: [],
        },
      });
      queryClient.setQueryData(["v2_reminder_settings"], updated);
      void queryClient.invalidateQueries({ queryKey: ["v2_notification_settings"] });
      toast.success(`Reset "${def.label}" to backend defaults`);
    } catch (err) {
      toast.error(formatCleanErrorMessage(err));
    }
  };

  return (
    <Card className="border-slate-200 dark:border-zinc-800 shadow-sm bg-white dark:bg-zinc-900">
      <CardHeader className="pb-3 border-b border-slate-100 dark:border-zinc-800">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                <BellRing className="h-4 w-4 text-emerald-700" />
                Global Organization Reminder Schedule (Admin Only)
              </CardTitle>
              <Badge
                variant="outline"
                className="border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200 text-[10px] font-semibold"
              >
                Applies to All Staff
              </Badge>
            </div>
            <CardDescription className="text-xs text-slate-500 mt-0.5">
              Customize organization-wide day intervals and recipient roles for every reminder category. Changes apply globally across all notified staff. Switched-off reminders send nothing and show no live alert.
            </CardDescription>
          </div>
          {isAdmin && (
            <div className="flex flex-wrap items-center gap-2">
              {disabledDefinitions.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={enableAllMutation.isPending || saveMutation.isPending}
                  onClick={() => enableAllMutation.mutate()}
                  className="h-8 text-xs border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-950/30 font-semibold"
                >
                  {enableAllMutation.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                  ) : null}
                  Enable All ({disabledDefinitions.length} Off)
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                disabled={dirtyKeys.size === 0 || saveMutation.isPending}
                onClick={() => saveMutation.mutate(undefined)}
                className="h-8 text-xs bg-emerald-800 hover:bg-emerald-900 text-white font-semibold"
              >
                {saveMutation.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin mr-1.5" />
                ) : (
                  <Save className="h-3.5 w-3.5 mr-1.5" />
                )}
                Save Reminder Changes ({dirtyKeys.size})
              </Button>
            </div>
          )}
        </div>
      </CardHeader>

      <CardContent className="pt-4 space-y-3">
        {query.isLoading ? (
          <div className="py-10 flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Loading reminder definitions from backend...</span>
          </div>
        ) : query.isError ? (
          <div className="p-3 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-300 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{formatCleanErrorMessage(query.error)}</span>
          </div>
        ) : definitions.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">
            No reminder definitions returned by backend.
          </div>
        ) : (
          <div className="space-y-3">
            {definitions.map((def) => {
              const draft = drafts[def.key] || {
                enabled: Boolean(Number(def.enabled ?? 0)),
                days: def.days || [],
                roles: def.roles || [],
              };
              const isBefore = String(def.counts).toLowerCase() !== "after";

              return (
                <div
                  key={def.key}
                  className={cn(
                    "p-3.5 rounded-xl border transition space-y-3",
                    draft.enabled
                      ? "border-slate-200 dark:border-zinc-800 bg-white dark:bg-[#131318]"
                      : "border-slate-200/70 dark:border-zinc-800/60 bg-slate-50/70 dark:bg-[#101014] opacity-85"
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {def.label}
                        </span>
                        <Badge variant="outline" className="text-[10px] font-mono">
                          {def.key}
                        </Badge>
                        <Badge variant="outline" className="text-[10px]">
                          {isBefore ? "Days before" : "Days after"}
                        </Badge>
                      </div>
                      {def.explain && (
                        <p className="text-[11px] text-slate-600 dark:text-zinc-400 flex items-start gap-1">
                          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-slate-400" />
                          <span>{def.explain}</span>
                        </p>
                      )}
                      {def.also_notified && (
                        <p className="text-[10.5px] text-slate-500">
                          Also notified: {def.also_notified}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <label className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          disabled={!isAdmin}
                          checked={draft.enabled}
                          onChange={(e) => updateDraft(def.key, { enabled: e.target.checked })}
                          className="h-4 w-4 rounded border-slate-300 accent-emerald-700"
                        />
                        <span>{draft.enabled ? "Enabled" : "Off"}</span>
                      </label>

                      {isAdmin && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => handleResetDefault(def)}
                          className="h-7 px-2 text-[11px] text-slate-600 hover:text-slate-900"
                          title={`Reset to default (${def.default_days.join(", ")})`}
                        >
                          <RotateCcw className="h-3 w-3 mr-1" />
                          Reset
                        </Button>
                      )}
                    </div>
                  </div>

                  {/* Trigger Days Chips + Add */}
                  <div className="space-y-1.5">
                    <div className="text-[10.5px] font-semibold text-slate-600 dark:text-zinc-400">
                      Notify{" "}
                      {isBefore
                        ? "before event (0 = same day, up to 3650 days before)"
                        : "after event (1 to 3650 days after)"}
                      {" "}— max 12 intervals
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {draft.days.map((d) => {
                        const chipText =
                          d === 0 && isBefore
                            ? "On the day (0d)"
                            : `${d} ${d === 1 ? "day" : "days"} ${isBefore ? "before" : "after"}`;
                        return (
                        <Badge
                          key={d}
                          variant="outline"
                          className="text-[11px] font-mono gap-1 py-0.5 px-2 bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800 text-emerald-900 dark:text-emerald-200"
                        >
                          <span>{chipText}</span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() =>
                                updateDraft(def.key, {
                                  days: draft.days.filter((x) => x !== d),
                                })
                              }
                              aria-label={`Remove ${d} days`}
                              className="hover:text-rose-600"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </Badge>
                      );
                      })}
                      {isAdmin && draft.days.length < 12 && (
                        <div className="inline-flex items-center gap-1">
                          <Input
                            type="number"
                            min={isBefore ? 0 : 1}
                            max={maxDays}
                            step={1}
                            value={dayInputs[def.key] || ""}
                            onChange={(e) =>
                              setDayInputs((prev) => ({ ...prev, [def.key]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                handleAddDayChip(def);
                              }
                            }}
                            placeholder={isBefore ? "e.g. 7" : "e.g. 14"}
                            className="h-7 w-20 text-xs font-mono"
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleAddDayChip(def)}
                            className="h-7 px-2 text-xs"
                          >
                            <Plus className="h-3 w-3" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Role Multi-Select Chips */}
                  {availableRoles.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[10.5px] font-semibold text-slate-600 dark:text-zinc-400">
                        Recipient Roles
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {availableRoles.map((role) => {
                          const selected = draft.roles.includes(role);
                          return (
                            <button
                              key={role}
                              type="button"
                              disabled={!isAdmin}
                              onClick={() =>
                                updateDraft(def.key, {
                                  roles: selected
                                    ? draft.roles.filter((r) => r !== role)
                                    : [...draft.roles, role],
                                })
                              }
                              className={cn(
                                "px-2 py-0.5 rounded-md border text-[10.5px] font-medium transition cursor-pointer",
                                selected
                                  ? "bg-emerald-800 text-white border-emerald-800"
                                  : "bg-slate-50 dark:bg-zinc-900 text-slate-600 dark:text-zinc-400 border-slate-200 dark:border-zinc-700 hover:bg-slate-100"
                              )}
                            >
                              {role}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
