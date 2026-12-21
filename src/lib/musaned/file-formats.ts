/** Supported spreadsheet/Excel file extensions for Musaned report imports. */
export const MUSANED_SPREADSHEET_EXTENSIONS = [
  ".xlsx",
  ".xls",
  ".xlsm",
  ".xlsb",
  ".csv",
] as const;

/** HTML file input `accept` attribute covering all supported Musaned Excel/spreadsheet formats. */
export const MUSANED_SPREADSHEET_INPUT_ACCEPT = [
  ...MUSANED_SPREADSHEET_EXTENSIONS,
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "application/vnd.ms-excel.sheet.macroEnabled.12",
  "application/vnd.ms-excel.sheet.binary.macroEnabled.12",
  "text/csv",
  "application/csv",
].join(",");

/** Returns true when `fileName` has a supported Excel/spreadsheet extension for Musaned import. */
export function isSupportedMusanedSpreadsheetFile(fileName: string): boolean {
  const lowerName = String(fileName || "").toLowerCase().trim();
  if (!lowerName) return false;
  return MUSANED_SPREADSHEET_EXTENSIONS.some(
    (ext) => lowerName.length > ext.length && lowerName.endsWith(ext)
  );
}
