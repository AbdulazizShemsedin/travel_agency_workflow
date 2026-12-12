"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, ChevronUp, X } from "lucide-react";
import { validateInlineOtherText } from "@/lib/applicant/otherFields";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------------- */
/* 1. Radix UI Headless Select Primitives (Custom Theme-Styled Dropdowns)   */
/* ------------------------------------------------------------------------- */

const RadixSelect = SelectPrimitive.Root;
const SelectGroup = SelectPrimitive.Group;
const SelectValue = SelectPrimitive.Value;

const SelectTrigger = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger> & {
    error?: boolean;
  }
>(({ className, children, error, ...props }, ref) => (
  <SelectPrimitive.Trigger
    ref={ref}
    className={cn(
      "flex h-9 w-full items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#141418] px-3 py-2 text-xs font-medium text-slate-800 dark:text-zinc-200 shadow-xs transition-all duration-150 cursor-pointer select-none",
      "border-slate-200 dark:border-[#272730] hover:border-slate-300 dark:hover:border-[#383844] hover:bg-slate-50 dark:hover:bg-[#18181f]",
      "focus:outline-none focus:ring-2 focus:ring-emerald-700/20 dark:focus:ring-emerald-500/20 focus:border-emerald-700 dark:focus:border-emerald-500",
      "disabled:cursor-not-allowed disabled:opacity-50 disabled:bg-slate-50 dark:disabled:bg-[#101014]",
      "[&>span]:truncate [&>span]:block whitespace-nowrap text-left",
      error && "border-rose-500 focus:ring-rose-500/20 focus:border-rose-500",
      className
    )}
    {...props}
  >
    {children}
    <SelectPrimitive.Icon asChild>
      <ChevronDown className="h-3.5 w-3.5 opacity-60 shrink-0 transition-transform duration-200 text-slate-500 dark:text-zinc-400" />
    </SelectPrimitive.Icon>
  </SelectPrimitive.Trigger>
));
SelectTrigger.displayName = "SelectTrigger";

const SelectScrollUpButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollUpButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollUpButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollUpButton
    ref={ref}
    className={cn(
      "flex cursor-default items-center justify-center py-1 text-slate-500 dark:text-zinc-400",
      className
    )}
    {...props}
  >
    <ChevronUp className="h-4 w-4" />
  </SelectPrimitive.ScrollUpButton>
));
SelectScrollUpButton.displayName = "SelectScrollUpButton";

const SelectScrollDownButton = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.ScrollDownButton>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.ScrollDownButton>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.ScrollDownButton
    ref={ref}
    className={cn(
      "flex cursor-default items-center justify-center py-1 text-slate-500 dark:text-zinc-400",
      className
    )}
    {...props}
  >
    <ChevronDown className="h-4 w-4" />
  </SelectPrimitive.ScrollDownButton>
));
SelectScrollDownButton.displayName = "SelectScrollDownButton";

const SelectContent = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Content>
>(({ className, children, position = "popper", ...props }, ref) => (
  <SelectPrimitive.Portal>
    <SelectPrimitive.Content
      ref={ref}
      className={cn(
        "relative z-[120] max-h-80 min-w-[8rem] overflow-hidden rounded-xl border bg-white dark:bg-[#131317] text-slate-900 dark:text-zinc-100 shadow-2xl transition-all",
        "border-slate-200/90 dark:border-[#272732]",
        "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2",
        position === "popper" &&
          "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
        className
      )}
      position={position}
      {...props}
    >
      <SelectScrollUpButton />
      <SelectPrimitive.Viewport
        className={cn(
          "p-1.5 space-y-0.5",
          position === "popper" &&
            "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)]"
        )}
      >
        {children}
      </SelectPrimitive.Viewport>
      <SelectScrollDownButton />
    </SelectPrimitive.Content>
  </SelectPrimitive.Portal>
));
SelectContent.displayName = "SelectContent";

const SelectLabel = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Label>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Label>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Label
    ref={ref}
    className={cn("px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400 dark:text-zinc-500", className)}
    {...props}
  />
));
SelectLabel.displayName = "SelectLabel";

const SelectItem = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Item>
>(({ className, children, ...props }, ref) => (
  <SelectPrimitive.Item
    ref={ref}
    className={cn(
      "relative flex w-full cursor-pointer select-none items-center rounded-lg py-2 pl-8.5 pr-3 text-xs font-medium text-slate-700 dark:text-zinc-200 outline-none transition-colors duration-100",
      "hover:bg-slate-100 dark:hover:bg-[#1d1d25] hover:text-slate-900 dark:hover:text-white",
      "focus:bg-emerald-50 dark:focus:bg-emerald-950/60 focus:text-emerald-950 dark:focus:text-emerald-300",
      "data-[disabled]:pointer-events-none data-[disabled]:opacity-40",
      className
    )}
    {...props}
  >
    <span className="absolute left-2.5 flex h-3.5 w-3.5 items-center justify-center">
      <SelectPrimitive.ItemIndicator>
        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 font-bold" />
      </SelectPrimitive.ItemIndicator>
    </span>

    <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
  </SelectPrimitive.Item>
));
SelectItem.displayName = "SelectItem";

const SelectSeparator = React.forwardRef<
  React.ElementRef<typeof SelectPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <SelectPrimitive.Separator
    ref={ref}
    className={cn("-mx-1 my-1 h-px bg-slate-100 dark:bg-[#22222a]", className)}
    {...props}
  />
));
SelectSeparator.displayName = "SelectSeparator";

/* ------------------------------------------------------------------------- */
/* 2. High-Level SimpleSelect (Radix-Powered Styled Dropdown with Options)     */
/* ------------------------------------------------------------------------- */

export interface SimpleSelectOption {
  value: string;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
}

export interface InlineOtherDropdownProps {
  allowOther?: boolean;
  otherOptionValue?: string;
  customValue?: string;
  onCustomValueChange?: (val: string) => void;
  otherPlaceholder?: string;
}

export { validateInlineOtherText };

interface InternalInlineOtherDropdownProps {
  options: SelectOptionItem[];
  value: string;
  onSelectValue: (val: string) => void;
  placeholder?: string;
  clearable?: boolean;
  clearLabel?: string;
  otherOptionValue: string;
  customValue: string;
  onCustomValueChange: (val: string) => void;
  otherPlaceholder: string;
  disabled?: boolean;
  error?: boolean;
  className?: string;
  id?: string;
  ariaLabel?: string;
}

function InternalInlineOtherDropdown({
  options,
  value,
  onSelectValue,
  placeholder = "Select...",
  clearable = false,
  clearLabel,
  otherOptionValue,
  customValue,
  onCustomValueChange,
  otherPlaceholder,
  disabled,
  error,
  className,
  id,
  ariaLabel,
}: InternalInlineOtherDropdownProps) {
  const [open, setOpen] = React.useState(false);
  const [editingOther, setEditingOther] = React.useState(false);
  const [otherError, setOtherError] = React.useState<string | null>(null);
  const [activeIndex, setActiveIndex] = React.useState<number>(-1);
  const [menuStyle, setMenuStyle] = React.useState<React.CSSProperties>({});

  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  const otherInputRef = React.useRef<HTMLInputElement | null>(null);

  const normalizedOptions = React.useMemo(() => {
    const hasOther = options.some((opt) => opt.value === otherOptionValue);
    if (hasOther) return options;
    return [...options, { value: otherOptionValue, label: otherOptionValue }];
  }, [options, otherOptionValue]);

  const isOtherSelected = value === otherOptionValue;
  const trimmedCustom = String(customValue || "").trim();

  const selectedOption = normalizedOptions.find((opt) => opt.value === value);
  let displayLabel: React.ReactNode = selectedOption?.label || placeholder;
  if (isOtherSelected) {
    displayLabel = trimmedCustom || selectedOption?.label || otherOptionValue;
  } else if (selectedOption && value !== "") {
    displayLabel = selectedOption.label;
  } else if (value !== "") {
    displayLabel = value;
  }

  const updateMenuPosition = React.useCallback(() => {
    if (!triggerRef.current || typeof window === "undefined") return;
    const rect = triggerRef.current.getBoundingClientRect();
    const width = Math.max(rect.width, 250);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUpward = spaceBelow < 240 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(160, Math.min(320, openUpward ? spaceAbove : spaceBelow));

    setMenuStyle(
      openUpward
        ? {
            position: "fixed",
            left,
            bottom: window.innerHeight - rect.top + 4,
            width,
            maxHeight,
          }
        : {
            position: "fixed",
            left,
            top: rect.bottom + 4,
            width,
            maxHeight,
          }
    );
  }, []);

  React.useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
    if (isOtherSelected) {
      setEditingOther(true);
    } else {
      setEditingOther(false);
    }
    const handleRelayout = () => updateMenuPosition();
    window.addEventListener("resize", handleRelayout);
    window.addEventListener("scroll", handleRelayout, true);
    return () => {
      window.removeEventListener("resize", handleRelayout);
      window.removeEventListener("scroll", handleRelayout, true);
    };
  }, [open, isOtherSelected, updateMenuPosition]);

  React.useEffect(() => {
    if (open && (editingOther || isOtherSelected)) {
      const frame = requestAnimationFrame(() => {
        otherInputRef.current?.focus();
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [open, editingOther, isOtherSelected]);

  React.useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    return () => document.removeEventListener("pointerdown", handlePointerDown);
  }, [open]);

  const handleChoosePredefined = (optVal: string) => {
    setOtherError(null);
    setEditingOther(false);
    if (customValue) {
      onCustomValueChange("");
    }
    onSelectValue(optVal);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleActivateOther = () => {
    setOtherError(null);
    if (value !== otherOptionValue) {
      onSelectValue(otherOptionValue);
    }
    setEditingOther(true);
    requestAnimationFrame(() => {
      otherInputRef.current?.focus();
    });
  };

  const handleConfirmOther = () => {
    const check = validateInlineOtherText(customValue, otherOptionValue);
    if (!check.valid) {
      setOtherError(check.error);
      otherInputRef.current?.focus();
      return;
    }
    setOtherError(null);
    if (value !== otherOptionValue) {
      onSelectValue(otherOptionValue);
    }
    onCustomValueChange(check.value);
    setEditingOther(false);
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleClear = () => {
    setOtherError(null);
    setEditingOther(false);
    onCustomValueChange("");
    onSelectValue("");
    setOpen(false);
    triggerRef.current?.focus();
  };

  const portalTarget = React.useMemo(() => {
    if (typeof document === "undefined") return null;
    const dialogHost = triggerRef.current?.closest('[role="dialog"]');
    return dialogHost || document.body;
  }, [open]);

  const menuContent =
    open && portalTarget
      ? createPortal(
          <div
            ref={menuRef}
            role="listbox"
            style={menuStyle}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                setOpen(false);
                triggerRef.current?.focus();
              } else if (e.key === "ArrowDown") {
                if (document.activeElement === otherInputRef.current) return;
                e.preventDefault();
                setActiveIndex((prev) =>
                  normalizedOptions.length === 0 ? -1 : (prev + 1) % normalizedOptions.length
                );
              } else if (e.key === "ArrowUp") {
                if (document.activeElement === otherInputRef.current) return;
                e.preventDefault();
                setActiveIndex((prev) =>
                  normalizedOptions.length === 0
                    ? -1
                    : prev <= 0
                    ? normalizedOptions.length - 1
                    : prev - 1
                );
              } else if (e.key === "Enter" && activeIndex >= 0 && document.activeElement !== otherInputRef.current) {
                const chosen = normalizedOptions[activeIndex];
                if (chosen && !chosen.disabled) {
                  e.preventDefault();
                  if (chosen.value === otherOptionValue) {
                    handleActivateOther();
                  } else {
                    handleChoosePredefined(chosen.value);
                  }
                }
              }
            }}
            className={cn(
              "z-[160] flex flex-col overflow-hidden rounded-xl border bg-white dark:bg-[#131317] text-slate-900 dark:text-zinc-100 shadow-2xl",
              "border-slate-200/90 dark:border-[#272732]"
            )}
          >
            <div className="overflow-y-auto p-1.5 space-y-0.5">
              {clearable && value !== "" && (
                <button
                  type="button"
                  role="option"
                  aria-selected={false}
                  onClick={handleClear}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs italic text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-[#1d1d25] transition-colors border-b border-slate-100 dark:border-zinc-800 mb-0.5 cursor-pointer"
                >
                  {clearLabel || "— Clear selection / None —"}
                </button>
              )}
              {!clearable && placeholder && options.every((o) => o.value !== "") && (
                <button
                  type="button"
                  role="option"
                  aria-selected={value === ""}
                  onClick={handleClear}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs italic text-slate-400 dark:text-zinc-500 hover:bg-slate-100 dark:hover:bg-[#1d1d25] transition-colors cursor-pointer"
                >
                  {placeholder}
                </button>
              )}
              {normalizedOptions.map((opt, idx) => {
                const isOtherRow = opt.value === otherOptionValue;
                const isSelected = value === opt.value;
                const isHighlighted = activeIndex === idx;

                if (isOtherRow) {
                  return (
                    <div
                      key={`other-row-${opt.value}-${idx}`}
                      onClick={handleActivateOther}
                      className={cn(
                        "rounded-lg transition-colors cursor-pointer",
                        (isSelected || editingOther)
                          ? "bg-emerald-50/70 dark:bg-emerald-950/35 border border-emerald-200/80 dark:border-emerald-800/60"
                          : "hover:bg-slate-100 dark:hover:bg-[#1d1d25]",
                        isHighlighted && "ring-1 ring-emerald-500/40"
                      )}
                    >
                      <div className="flex items-center gap-2 p-1.5 pl-2">
                        <button
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-zinc-100 shrink-0 py-1 cursor-pointer"
                        >
                          <span className="flex h-3.5 w-3.5 items-center justify-center shrink-0">
                            {isSelected && (
                              <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                            )}
                          </span>
                          <span>{opt.label}</span>
                        </button>

                        {(editingOther || isSelected) && (
                          <div className="flex items-center gap-1 flex-1 min-w-0">
                            <input
                              ref={otherInputRef}
                              type="text"
                              value={customValue}
                              placeholder={otherPlaceholder}
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => {
                                e.stopPropagation();
                                if (e.key === "Enter") {
                                  e.preventDefault();
                                  handleConfirmOther();
                                } else if (e.key === "Escape") {
                                  e.preventDefault();
                                  setOpen(false);
                                  triggerRef.current?.focus();
                                }
                              }}
                              onChange={(e) => {
                                if (value !== otherOptionValue) {
                                  onSelectValue(otherOptionValue);
                                }
                                setOtherError(null);
                                onCustomValueChange(e.target.value);
                              }}
                              className="h-7 flex-1 min-w-0 rounded-md border border-emerald-400/70 dark:border-emerald-700 bg-white dark:bg-[#111116] px-2 text-xs font-medium text-slate-900 dark:text-zinc-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                            />
                            <button
                              type="button"
                              aria-label="Apply custom value"
                              title="Confirm"
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleConfirmOther();
                              }}
                              className="h-7 px-2 rounded-md bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-semibold inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                      {otherError && (
                        <p className="px-2.5 pb-1.5 text-[11px] font-medium text-rose-600 dark:text-rose-400">
                          {otherError}
                        </p>
                      )}
                    </div>
                  );
                }

                return (
                  <button
                    key={`opt-${opt.value}-${idx}`}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    disabled={opt.disabled}
                    onClick={() => handleChoosePredefined(opt.value)}
                    className={cn(
                      "relative flex w-full cursor-pointer select-none items-center rounded-lg py-2 pl-8 pr-3 text-left text-xs font-medium text-slate-700 dark:text-zinc-200 outline-none transition-colors duration-100",
                      "hover:bg-slate-100 dark:hover:bg-[#1d1d25] hover:text-slate-900 dark:hover:text-white",
                      isSelected && "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-950 dark:text-emerald-300 font-semibold",
                      isHighlighted && "bg-slate-100 dark:bg-[#1d1d25]",
                      opt.disabled && "pointer-events-none opacity-40"
                    )}
                  >
                    <span className="absolute left-2.5 flex h-3.5 w-3.5 items-center justify-center">
                      {isSelected && (
                        <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      )}
                    </span>
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>,
          portalTarget
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        id={id ? `trigger-${id}` : undefined}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => {
          if (disabled) return;
          setOpen((prev) => !prev);
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "ArrowDown" || e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen(true);
          } else if (e.key === "Escape" && open) {
            e.preventDefault();
            setOpen(false);
          }
        }}
        className={cn(
          "flex h-9 w-full items-center justify-between gap-2 rounded-lg border bg-white dark:bg-[#141418] px-3 py-2 text-xs font-medium text-slate-900 dark:text-zinc-100 shadow-xs transition-all duration-150 cursor-pointer select-none text-left",
          "border-slate-300 dark:border-[#26262d] hover:border-slate-400 dark:hover:border-[#383842] hover:bg-slate-50/70 dark:hover:bg-[#18181f]",
          "focus:outline-none focus:ring-2 focus:ring-emerald-700/20 dark:focus:ring-emerald-500/20 focus:border-emerald-700 dark:focus:border-emerald-500",
          error && "border-rose-500 focus:ring-rose-500/20 focus:border-rose-500 ring-1 ring-rose-500",
          disabled && "cursor-not-allowed opacity-50 bg-slate-50 dark:bg-[#101014]",
          className
        )}
      >
        <span
          className={cn(
            "truncate flex-1",
            value === "" && !trimmedCustom && "text-slate-400 dark:text-zinc-500"
          )}
        >
          {displayLabel}
        </span>
        <ChevronDown
          className={cn(
            "h-3.5 w-3.5 opacity-60 shrink-0 transition-transform duration-200 text-slate-500 dark:text-zinc-400",
            open && "rotate-180"
          )}
        />
      </button>
      {menuContent}
    </>
  );
}

export interface SimpleSelectProps extends InlineOtherDropdownProps {
  value?: string;
  defaultValue?: string;
  onValueChange?: (val: string) => void;
  placeholder?: string;
  options: (SimpleSelectOption | string)[];
  className?: string;
  triggerClassName?: string;
  contentClassName?: string;
  disabled?: boolean;
  error?: boolean;
  name?: string;
  "aria-label"?: string;
  clearable?: boolean;
}

export function SimpleSelect({
  value,
  defaultValue,
  onValueChange,
  placeholder = "Select option...",
  options,
  className,
  triggerClassName,
  contentClassName,
  disabled,
  error,
  "aria-label": ariaLabel,
  clearable = true,
  allowOther = false,
  otherOptionValue = "Other",
  customValue = "",
  onCustomValueChange,
  otherPlaceholder = "Type custom value...",
}: SimpleSelectProps) {
  const [internalVal, setInternalVal] = React.useState(defaultValue ?? "");
  const isControlled = value !== undefined;
  const activeValue = isControlled ? value : internalVal;

  const normalizedOptions: SimpleSelectOption[] = React.useMemo(() => {
    return options.map((opt) =>
      typeof opt === "string" ? { value: opt, label: opt } : opt
    );
  }, [options]);

  const handleValueChange = (newVal: string) => {
    const resolved = newVal === "__clear_select_value__" ? "" : newVal;
    if (!isControlled) {
      setInternalVal(resolved);
    }
    onValueChange?.(resolved);
  };

  if (allowOther && onCustomValueChange) {
    return (
      <div className="relative w-full">
        <InternalInlineOtherDropdown
          options={normalizedOptions.map((o) => ({
            value: o.value,
            label: o.label,
            disabled: o.disabled,
          }))}
          value={activeValue}
          onSelectValue={handleValueChange}
          placeholder={placeholder}
          clearable={clearable}
          otherOptionValue={otherOptionValue}
          customValue={customValue}
          onCustomValueChange={onCustomValueChange}
          otherPlaceholder={otherPlaceholder}
          disabled={disabled}
          error={error}
          className={cn(triggerClassName, className)}
          ariaLabel={ariaLabel}
        />
      </div>
    );
  }

  const hasSelectedValue = Boolean(value && value !== "" && value !== "All");

  return (
    <div className="relative w-full">
      <RadixSelect
        value={value}
        defaultValue={defaultValue}
        onValueChange={handleValueChange}
        disabled={disabled}
      >
        <SelectTrigger
          className={cn(triggerClassName, className)}
          error={error}
          aria-label={ariaLabel}
        >
          <div className="flex items-center justify-between w-full min-w-0 gap-1.5">
            <span className="truncate flex-1 text-left block">
              <SelectValue placeholder={placeholder} />
            </span>
          </div>
        </SelectTrigger>
        <SelectContent className={contentClassName}>
          {clearable && hasSelectedValue && (
            <SelectItem
              key="__clear_item__"
              value="__clear_select_value__"
              className="text-slate-400 dark:text-zinc-500 italic text-xs py-1.5 border-b border-slate-100 dark:border-zinc-800"
            >
              — Clear selection / None —
            </SelectItem>
          )}
          {normalizedOptions.map((opt) => (
            <SelectItem key={opt.value} value={opt.value}>
              <div className="flex items-center gap-2">
                {opt.icon && <span className="shrink-0">{opt.icon}</span>}
                <span>{opt.label}</span>
              </div>
            </SelectItem>
          ))}
        </SelectContent>
      </RadixSelect>
    </div>
  );
}

/* ------------------------------------------------------------------------- */
/* 3. Themed Native Form Select (Direct RHF Support with Styled UI)          */
/* ------------------------------------------------------------------------- */

export interface SelectOptionItem {
  value: string;
  label: React.ReactNode;
  disabled?: boolean;
}

export interface NativeSelectProps
  extends React.SelectHTMLAttributes<HTMLSelectElement>,
    InlineOtherDropdownProps {
  error?: boolean;
  placeholder?: string;
}

const EMPTY_VALUE_KEY = "__select_empty__";

function extractOptionsFromChildren(
  children: React.ReactNode,
  seenValues: Set<string>,
  items: SelectOptionItem[],
  defaultTracker: { value?: string }
) {
  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return;
    if (child.type === React.Fragment || child.type === "optgroup") {
      extractOptionsFromChildren(
        (child.props as any)?.children,
        seenValues,
        items,
        defaultTracker
      );
      return;
    }
    if (child.type === "option" || (child.props as any)?.value !== undefined) {
      const childProps = child.props as any;
      const val = String(childProps.value ?? "");
      const label = childProps.children ?? childProps.label ?? String(childProps.value);
      const labelStr = typeof label === "string" ? label : "";

      if (childProps.selected || childProps.defaultSelected || labelStr.includes("(Default)")) {
        if (!defaultTracker.value && val !== "") {
          defaultTracker.value = val;
        }
      }

      if (!seenValues.has(val)) {
        seenValues.add(val);
        items.push({
          value: val,
          label,
          disabled: Boolean(childProps.disabled),
        });
      }
    }
  });
}

const Select = React.forwardRef<HTMLSelectElement, NativeSelectProps>(
  (
    {
      className,
      children,
      placeholder,
      error,
      id,
      name,
      value: controlledValue,
      defaultValue,
      onChange,
      onBlur,
      disabled,
      allowOther = false,
      otherOptionValue = "Other",
      customValue = "",
      onCustomValueChange,
      otherPlaceholder = "Type custom value...",
      ...props
    },
    ref
  ) => {
    // 1. Extract options from children (supports fragments & optgroups) with deduplication
    const { options, defaultFromOptions } = React.useMemo(() => {
      const items: SelectOptionItem[] = [];
      const seenValues = new Set<string>();
      const defaultTracker: { value?: string } = {};

      if (placeholder) {
        seenValues.add("");
      }

      extractOptionsFromChildren(children, seenValues, items, defaultTracker);

      if (!defaultTracker.value && !placeholder && items.length > 0 && !items.some((o) => o.value === "")) {
        defaultTracker.value = items[0].value;
      }

      return { options: items, defaultFromOptions: defaultTracker.value };
    }, [children, placeholder]);

    // Internal value handling
    const initialDefault = React.useMemo(() => {
      if (defaultValue !== undefined) return String(defaultValue);
      if (defaultFromOptions !== undefined) return defaultFromOptions;
      return "";
    }, [defaultValue, defaultFromOptions]);

    const [uncontrolledValue, setUncontrolledValue] = React.useState<string>(initialDefault);

    const isControlled = controlledValue !== undefined;

    React.useEffect(() => {
      if (defaultValue !== undefined && !isControlled) {
        setUncontrolledValue(String(defaultValue));
      } else if (defaultFromOptions !== undefined && !isControlled && !uncontrolledValue) {
        setUncontrolledValue(defaultFromOptions);
      }
    }, [defaultValue, defaultFromOptions, isControlled, uncontrolledValue]);

    const rawValue = isControlled ? String(controlledValue ?? "") : uncontrolledValue;
    const radixValue = rawValue === "" ? EMPTY_VALUE_KEY : rawValue;

    const hiddenSelectRef = React.useRef<HTMLSelectElement | null>(null);

    const setRefs = React.useCallback(
      (node: HTMLSelectElement | null) => {
        hiddenSelectRef.current = node;
        if (node) {
          if (node.value && !isControlled && (!uncontrolledValue || uncontrolledValue === "")) {
            setUncontrolledValue(node.value);
          }
          const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
          if (descriptor && descriptor.set) {
            const originalSet = descriptor.set;
            Object.defineProperty(node, "value", {
              set: function (newVal) {
                originalSet.call(this, newVal);
                setUncontrolledValue(String(newVal));
              },
              get: function () {
                return descriptor.get ? descriptor.get.call(this) : this.getAttribute("value");
              },
              configurable: true,
            });
          }
        }
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          (ref as React.MutableRefObject<HTMLSelectElement | null>).current = node;
        }
      },
      [ref, isControlled, uncontrolledValue]
    );

    const handleValueChange = (newRadixVal: string) => {
      const realVal = newRadixVal === EMPTY_VALUE_KEY ? "" : newRadixVal;
      if (!isControlled) {
        setUncontrolledValue(realVal);
      }
      if (hiddenSelectRef.current) {
        hiddenSelectRef.current.value = realVal;
        const event = new Event("change", { bubbles: true });
        hiddenSelectRef.current.dispatchEvent(event);
      }
      if (onChange) {
        const syntheticEvent = {
          target: { name: name || id || "", value: realVal },
          currentTarget: { name: name || id || "", value: realVal },
        } as React.ChangeEvent<HTMLSelectElement>;
        onChange(syntheticEvent);
      }
    };

    // Find display label (never blank out an async/dynamic value that is temporarily absent from options)
    const selectedOption = options.find((opt) => opt.value === rawValue);
    const displayLabel =
      selectedOption?.label && rawValue !== ""
        ? selectedOption.label
        : rawValue !== ""
        ? rawValue
        : placeholder || selectedOption?.label || "Select...";

    return (
      <div className="relative w-full" id={id ? `select-wrapper-${id}` : undefined}>
        {/* Hidden select to preserve standard form submission and RHF ref registration */}
        <select
          ref={setRefs}
          id={id}
          name={name}
          value={rawValue}
          onChange={onChange}
          onBlur={onBlur}
          disabled={disabled}
          className="sr-only opacity-0 pointer-events-none absolute h-0 w-0"
          tabIndex={-1}
          aria-hidden="true"
          {...props}
        >
          {placeholder && <option value="">{placeholder}</option>}
          {options.map((opt, idx) => (
            <option key={`native-opt-${opt.value}-${idx}`} value={opt.value} disabled={opt.disabled}>
              {typeof opt.label === "string" ? opt.label : opt.value}
            </option>
          ))}
        </select>

        {allowOther && onCustomValueChange ? (
          <InternalInlineOtherDropdown
            options={options}
            value={rawValue}
            onSelectValue={(realVal) =>
              handleValueChange(realVal === "" ? EMPTY_VALUE_KEY : realVal)
            }
            placeholder={placeholder || "Select..."}
            otherOptionValue={otherOptionValue}
            customValue={customValue}
            onCustomValueChange={onCustomValueChange}
            otherPlaceholder={otherPlaceholder}
            disabled={disabled}
            error={error}
            className={className}
            id={id}
            ariaLabel={props["aria-label"]}
          />
        ) : (
          /* Custom Themed Radix UI Dropdown */
          <RadixSelect
            value={radixValue}
            onValueChange={handleValueChange}
            disabled={disabled}
          >
            <SelectTrigger
              className={cn(
                "flex h-9 w-full items-center justify-between rounded-lg border bg-white dark:bg-[#141418] px-3 py-2 text-xs font-medium text-slate-900 dark:text-zinc-100 shadow-xs transition-all duration-150 cursor-pointer select-none",
                "border-slate-300 dark:border-[#26262d] hover:border-slate-400 dark:hover:border-[#383842]",
                "focus:outline-none focus:ring-2 focus:ring-emerald-700/20 dark:focus:ring-emerald-500/20 focus:border-emerald-700 dark:focus:border-emerald-500",
                error && "border-rose-500 focus:ring-rose-500/20 focus:border-rose-500 ring-1 ring-rose-500",
                disabled && "cursor-not-allowed opacity-50 bg-slate-50 dark:bg-[#101014]",
                className
              )}
              error={error}
              id={id ? `trigger-${id}` : undefined}
            >
              <span className={cn("truncate", !rawValue && "text-slate-400 dark:text-zinc-500")}>
                {displayLabel}
              </span>
            </SelectTrigger>
            <SelectContent className="border border-slate-200/90 dark:border-[#272732] shadow-2xl bg-white dark:bg-[#131317] rounded-xl max-h-72 z-[120]">
              {placeholder && (
                <SelectItem
                  key="select-placeholder-item"
                  value={EMPTY_VALUE_KEY}
                  className="text-slate-400 dark:text-zinc-500 text-xs italic py-2"
                >
                  {placeholder}
                </SelectItem>
              )}
              {options.map((opt, idx) => {
                const itemVal = opt.value === "" ? EMPTY_VALUE_KEY : opt.value;
                return (
                  <SelectItem
                    key={`select-opt-${itemVal}-${idx}`}
                    value={itemVal}
                    disabled={opt.disabled}
                    className="py-2 text-xs font-medium cursor-pointer rounded-lg hover:bg-slate-100 dark:hover:bg-[#1f1f28]"
                  >
                    {opt.label}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </RadixSelect>
        )}
      </div>
    );
  }
);
Select.displayName = "Select";

const NativeSelect = Select;

export {
  Select,
  NativeSelect,
  RadixSelect,
  SelectGroup,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectLabel,
  SelectItem,
  SelectSeparator,
  SelectScrollUpButton,
  SelectScrollDownButton,
};
