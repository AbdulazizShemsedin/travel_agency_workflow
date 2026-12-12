"use client";

import * as React from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Plus,
  Building2,
  Loader2,
  X,
  CheckCircle2,
  Globe,
  Phone,
  Mail,
  User,
  Edit2,
  Search,
  Coins,
  ShieldAlert,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  MoreVertical,
  Filter,
} from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { formatCleanErrorMessage } from "@/lib/utils/error-formatter";
import { useAuth } from "@/components/providers/AuthProvider";
import {
  listContractorsV2,
  createContractorV2,
  updateContractorV2,
  V2ContractorItem,
  REGISTERED_WORKFLOW_COUNTRIES,
} from "@/lib/api/v2";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Popover, PopoverTrigger, PopoverContent } from "@/components/ui/popover";
import { ContractorRateMatrixModal } from "@/components/contractors/ContractorRateMatrixModal";
import { isAdminUser } from "@/lib/auth/permissions";

export default function ContractorsPage() {
  const queryClient = useQueryClient();
  const { authUser, user, roles, isReadOnly } = useAuth();
  const isContractorReadOnly = Boolean(
    isReadOnly && isReadOnly("contractors")
  );
  const isAdmin = Boolean(
    isAdminUser(authUser) ||
    user === "Administrator" ||
    (authUser?.email && authUser.email.toLowerCase() === "administrator") ||
    (roles || []).some((r: any) => {
      const s = String(r?.role || r?.name || r).toLowerCase().trim();
      return s === "administrator" || s === "system manager" || s === "admin";
    })
  );

  const [isAddModalOpen, setIsAddModalOpen] = React.useState(false);
  const [editingContractor, setEditingContractor] = React.useState<V2ContractorItem | null>(null);
  const [rateMatrixContractor, setRateMatrixContractor] = React.useState<V2ContractorItem | null>(null);
  const [openActionMenuId, setOpenActionMenuId] = React.useState<string | null>(null);

  // Add Form State
  const [formData, setFormData] = React.useState({
    company_name: "",
    country: "Saudi Arabia",
    contact_person: "",
    phone: "",
    whatsapp: "",
    email: "",
    notes: "",
  });

  // Edit Form State
  const [editFormData, setEditFormData] = React.useState({
    contractor_name: "",
    country: "Saudi Arabia",
    contact_person: "",
    phone: "",
    whatsapp: "",
    email: "",
    communication_manager: "",
    notes: "",
  });

  const [successMessage, setSuccessMessage] = React.useState<string | null>(null);

  const { data: contractors = [], isLoading } = useQuery({
    queryKey: ["contractors_v2_page"],
    queryFn: () => listContractorsV2(),
  });

  // Country & Search Filter State
  const [selectedCountry, setSelectedCountry] = React.useState<string>("All");
  const [searchQuery, setSearchQuery] = React.useState<string>("");

  // Unique Countries from dataset
  const availableCountries = React.useMemo(() => {
    const set = new Set<string>();
    contractors.forEach((c) => {
      if (c.country && typeof c.country === "string" && c.country.trim()) {
        set.add(c.country.trim());
      }
    });
    return ["All", ...Array.from(set).sort()];
  }, [contractors]);

  // Registered corridor countries for contractor creation/editing, scaling with newly added workflows or backend records
  const registeredCountries = React.useMemo(() => {
    const countrySet = new Set<string>(REGISTERED_WORKFLOW_COUNTRIES);
    contractors.forEach((c) => {
      if (c.country && typeof c.country === "string" && c.country.trim()) {
        countrySet.add(c.country.trim());
      }
    });
    return Array.from(countrySet);
  }, [contractors]);

  // Filtered Contractors
  const filteredContractors = React.useMemo(() => {
    return contractors.filter((c) => {
      if (selectedCountry !== "All") {
        const cCountry = (c.country || "Saudi Arabia").toLowerCase().trim();
        if (cCountry !== selectedCountry.toLowerCase().trim()) return false;
      }
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const name = (c.contractor_name || c.company_name || c.name || "").toLowerCase();
        const contact = (c.contact_person || "").toLowerCase();
        const email = (c.email || "").toLowerCase();
        const phone = (c.phone || c.whatsapp || c.whatsapp_phone || "").toLowerCase();
        const country = (c.country || "").toLowerCase();
        if (
          !name.includes(query) &&
          !contact.includes(query) &&
          !email.includes(query) &&
          !phone.includes(query) &&
          !country.includes(query)
        ) {
          return false;
        }
      }
      return true;
    });
  }, [contractors, selectedCountry, searchQuery]);

  // Desktop viewport-fitting pagination state for Contractors
  const [contractorPage, setContractorPage] = React.useState<number>(1);
  const contractorPageSize = 8;
  const totalContractorPages = Math.ceil(filteredContractors.length / contractorPageSize) || 1;

  React.useEffect(() => {
    setContractorPage(1);
  }, [selectedCountry, searchQuery]);

  const paginatedContractors = React.useMemo(() => {
    const start = (contractorPage - 1) * contractorPageSize;
    return filteredContractors.slice(start, start + contractorPageSize);
  }, [filteredContractors, contractorPage, contractorPageSize]);

  // Mutation 1: Add Contractor
  const addContractorMutation = useMutation({
    mutationFn: (data: any) =>
      createContractorV2({
        contractor_name: data.company_name,
        company_name: data.company_name,
        country: data.country,
        contact_person: data.contact_person,
        phone: data.phone,
        whatsapp: data.whatsapp,
        email: data.email,
        notes: data.notes,
      }),
    onSuccess: (newCon: any) => {
      queryClient.invalidateQueries({ queryKey: ["contractors_v2_page"] });
      setIsAddModalOpen(false);
      setFormData({
        company_name: "",
        country: "Saudi Arabia",
        contact_person: "",
        phone: "",
        whatsapp: "",
        email: "",
        notes: "",
      });
      setSuccessMessage(`Contractor ${newCon?.contractor_name || newCon?.company_name || newCon?.name || "Agency"} registered successfully!`);
      setTimeout(() => setSuccessMessage(null), 4000);
    },
    onError: (err: any) => {
      toast.error("Failed to add contractor agency", {
        description: formatCleanErrorMessage(err),
      });
    },
  });

  // Mutation 2: Edit Contractor
  const updateContractorMutation = useMutation({
    mutationFn: (payload: { name: string; values: any }) =>
      updateContractorV2(payload.name, payload.values),
    onSuccess: (res: any, variables) => {
      // Optimistically / immediately update the React Query cache so the UI reflects changes instantly
      queryClient.setQueryData<V2ContractorItem[]>(["contractors_v2_page"], (old = []) => {
        return old.map((con) => {
          if (con.name === variables.name) {
            const updatedName = variables.values.contractor_name || con.contractor_name;
            return {
              ...con,
              ...variables.values,
              name: res?.name || variables.name,
              contractor_name: updatedName,
              company_name: updatedName,
              country: variables.values.country || con.country,
              contact_person: variables.values.contact_person !== undefined ? variables.values.contact_person : con.contact_person,
              phone: variables.values.phone !== undefined ? variables.values.phone : con.phone,
              whatsapp: variables.values.whatsapp !== undefined ? variables.values.whatsapp : con.whatsapp,
              communication_manager: variables.values.communication_manager !== undefined ? variables.values.communication_manager : con.communication_manager,
              email: variables.values.email !== undefined ? variables.values.email : con.email,
              notes: variables.values.notes !== undefined ? variables.values.notes : con.notes,
            };
          }
          return con;
        });
      });
      queryClient.invalidateQueries({ queryKey: ["contractors_v2_page"] });
      queryClient.refetchQueries({ queryKey: ["contractors_v2_page"] });
      setEditingContractor(null);
      setSuccessMessage(`Agency "${variables.values.contractor_name || variables.name}" updated successfully!`);
      setTimeout(() => setSuccessMessage(null), 4000);
      toast.success("Contractor agency details updated successfully!");
    },
    onError: (err: any) => {
      toast.error("Failed to update contractor agency", {
        description: formatCleanErrorMessage(err),
      });
    },
  });

  const handleOpenEdit = (c: V2ContractorItem) => {
    setEditingContractor(c);
    setEditFormData({
      contractor_name: c.contractor_name || c.company_name || c.name || "",
      country: c.country || "Saudi Arabia",
      contact_person: c.contact_person || "",
      phone: c.phone || c.telephone || (c as any).phone_number || (c as any).office_phone || "",
      whatsapp: c.whatsapp || c.whatsapp_phone || (c as any).mobile_no || "",
      email: c.email || "",
      communication_manager: c.communication_manager || "",
      notes: c.notes || "",
    });
  };

  const handleSubmitAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.company_name.trim()) {
      toast.error("Agency Name Required", {
        description: "Foreign contractor agency name is strictly required.",
      });
      return;
    }
    if (!formData.country.trim()) {
      toast.error("Operating Country Required", {
        description: "Operating destination country (e.g. Saudi Arabia, Kuwait) is strictly required.",
      });
      return;
    }

    addContractorMutation.mutate({
      company_name: formData.company_name.trim(),
      country: formData.country.trim(),
      contact_person: formData.contact_person.trim(),
      phone: formData.phone.trim(),
      whatsapp: formData.whatsapp.trim(),
      email: formData.email.trim().toLowerCase(),
      active_status: 1,
      notes: formData.notes.trim(),
    });
  };

  const handleSubmitEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingContractor) return;
    updateContractorMutation.mutate({
      name: editingContractor.name,
      values: {
        contractor_name: editFormData.contractor_name,
        country: editFormData.country,
        contact_person: editFormData.contact_person,
        phone: editFormData.phone,
        whatsapp: editFormData.whatsapp,
        email: editFormData.email.trim(),
        communication_manager: editFormData.communication_manager,
        notes: editFormData.notes,
      },
    });
  };

  if (!isAdmin) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center my-12 rounded-2xl border border-slate-200 dark:border-[#222227] bg-white dark:bg-[#121215] shadow-xs">
        <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400 mb-4">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h2 className="text-lg font-bold text-slate-900 dark:text-white">Admin Access Restricted</h2>
        <p className="text-xs text-slate-500 dark:text-zinc-400 max-w-md mt-1 mb-5">
          Administrator privileges required.
        </p>
        <Link href="/dashboard">
          <Button variant="outline" size="sm" className="text-xs">
            Return to Dashboard
          </Button>
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Foreign Agencies
          </h2>
          <p className="text-xs text-slate-500 dark:text-zinc-400 mt-0.5">
            Manage partner agencies, contacts, and commission rates.
          </p>
        </div>
        <Button
          onClick={() => setIsAddModalOpen(true)}
          data-tour="contractors-rate-matrix-button"
          className="bg-emerald-900 hover:bg-emerald-950 dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white font-semibold text-xs shadow-sm"
        >
          <Plus className="mr-1.5 h-3.5 w-3.5" /> Add Agency
        </Button>
      </div>

      {successMessage && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 dark:bg-emerald-950/60 p-3 text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
          <Input
            type="search"
            placeholder="Search agency, contact, email, phone..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9 h-9 text-xs bg-white dark:bg-[#141418] border-slate-200 dark:border-[#26262d]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <span className="text-xs font-semibold text-slate-500 dark:text-zinc-400">Country:</span>
          </div>
          <div className="min-w-[180px]">
            <Select
              value={selectedCountry}
              onChange={(e) => setSelectedCountry(e.target.value)}
              className="h-9 text-xs font-semibold"
              aria-label="Filter Agencies by Country"
            >
              {availableCountries.map((country) => {
                const count =
                  country === "All"
                    ? contractors.length
                    : contractors.filter((c) => (c.country || "Saudi Arabia").toLowerCase().trim() === country.toLowerCase().trim()).length;
                return (
                  <option key={country} value={country}>
                    {country === "All" ? `All Countries (${count})` : `${country} (${count})`}
                  </option>
                );
              })}
            </Select>
          </div>
          {selectedCountry !== "All" && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelectedCountry("All")}
              className="h-9 px-2 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-zinc-200"
            >
              Reset
            </Button>
          )}
        </div>
      </div>

      {/* Contractors Table */}
      <div data-tour="contractors-table" className="overflow-hidden rounded-xl border border-slate-200/80 dark:border-[#222227] bg-white dark:bg-[#121215] shadow-xs">
        {isLoading ? (
          <div className="flex items-center justify-center p-12">
            <Loader2 className="h-6 w-6 animate-spin text-emerald-800 dark:text-emerald-400" />
            <span className="ml-2 text-xs text-slate-500">Loading agencies...</span>
          </div>
        ) : (
          <div className="w-full max-w-full min-w-0 overflow-x-auto overflow-y-auto lg:overflow-hidden touch-pan-x">
            <table className="w-full min-w-[750px] lg:min-w-0 text-left text-xs lg:table-fixed">
              <thead className="sticky top-0 z-20 border-b border-slate-100 dark:border-[#222227] bg-slate-50/95 dark:bg-[#16161b]/95 backdrop-blur-xs text-slate-500 dark:text-zinc-400 uppercase tracking-wider font-semibold text-[10.5px] xl:text-[11px] leading-snug">
                <tr>
                  <th className="px-2.5 py-2.5 lg:w-[12%] 2xl:w-[11%] whitespace-normal break-words">Agency ID</th>
                  <th className="px-2.5 py-2.5 lg:w-[22%] 2xl:w-[20%] whitespace-normal break-words">Agency Name</th>
                  <th className="px-2.5 py-2.5 lg:w-[11%] 2xl:w-[10%] whitespace-normal break-words">Country</th>
                  <th className="px-2.5 py-2.5 lg:w-[20%] 2xl:w-[18%] whitespace-normal break-words">Contact Email</th>
                  <th className="px-2.5 py-2.5 lg:w-[18%] 2xl:w-[16%] whitespace-normal break-words">Phone & Contact</th>
                  <th className="px-2.5 py-2.5 lg:w-[9%] 2xl:w-[8%] text-center whitespace-normal break-words">Status</th>
                  <th className="px-2.5 py-2.5 lg:w-[8%] 2xl:w-[17%] text-right whitespace-normal break-words">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#222227]">
                {filteredContractors.length > 0 ? (
                  paginatedContractors.map((c) => {
                  const contactEmail = c.email;
                  return (
                    <tr key={c.name} className="hover:bg-slate-50/80 dark:hover:bg-[#16161c]/80 transition">
                      <td className="px-3 py-2 lg:px-4 lg:py-2 font-mono font-bold text-slate-800 dark:text-zinc-200">{c.name}</td>
                      <td className="px-3 py-2 lg:px-4 lg:py-2">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {c.contractor_name || c.company_name || c.name}
                        </div>
                        {c.communication_manager && (
                          <span className="text-[10px] text-slate-400 dark:text-zinc-500">
                            Mgr: {c.communication_manager}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 lg:px-4 lg:py-2 text-slate-600 dark:text-zinc-300">{c.country || "Saudi Arabia"}</td>
                      <td className="px-3 py-2 lg:px-4 lg:py-2 font-mono">
                        {contactEmail ? (
                          <span className="text-slate-800 dark:text-zinc-300">{contactEmail}</span>
                        ) : (
                          <span className="text-slate-400 dark:text-zinc-500 italic">Not provided</span>
                        )}
                      </td>
                      <td className="px-3 py-2 lg:px-4 lg:py-2 text-slate-600 dark:text-zinc-300">
                        <div>{c.contact_person || "Operations Desk"}</div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {c.whatsapp || c.whatsapp_phone || c.phone || "No Phone"}
                        </div>
                      </td>
                      <td className="px-3 py-2 lg:px-4 lg:py-2 text-center">
                        <Badge variant="success">Active</Badge>
                      </td>
                      <td className="px-3 py-2 lg:px-4 lg:py-2 text-right">
                        {/* 1. Large screens with ample horizontal space (2xl): Inline Action Buttons */}
                        <div className="hidden 2xl:flex items-center justify-end gap-1.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setRateMatrixContractor(c)}
                            className="h-7 px-2.5 text-xs border-emerald-500/40 text-emerald-800 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 font-medium"
                            title="Manage Default Commission Rates"
                          >
                            <Coins className="h-3 w-3 mr-1 text-emerald-600" />
                            Rates
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => handleOpenEdit(c)}
                            className="h-7 px-2.5 text-xs border-slate-200 dark:border-[#2a2a35] text-slate-700 dark:text-zinc-300 hover:bg-slate-50 dark:hover:bg-[#1a1a22]"
                            title="Edit Contractor Info"
                          >
                            <Edit2 className="h-3 w-3 mr-1" />
                            Edit
                          </Button>
                        </div>

                        {/* 2. Narrower desktop viewports (< 2xl): Compact Vertical Three-Dot Menu */}
                        <div className="flex 2xl:hidden items-center justify-end">
                          <Popover
                            open={openActionMenuId === c.name}
                            onOpenChange={(isOpen) => setOpenActionMenuId(isOpen ? c.name : null)}
                          >
                            <PopoverTrigger asChild>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-label="Agency actions"
                                className="h-7 w-7 p-0 rounded-lg hover:bg-slate-100 dark:hover:bg-[#1f1f27] text-slate-600 dark:text-zinc-300"
                              >
                                <MoreVertical className="h-4 w-4" />
                              </Button>
                            </PopoverTrigger>
                            <PopoverContent
                              align="end"
                              className="w-44 p-1.5 shadow-xl border-slate-200 dark:border-[#2a2a35] bg-white dark:bg-[#121216] rounded-xl z-50"
                            >
                              <div className="flex flex-col gap-0.5 text-xs">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    setRateMatrixContractor(c);
                                  }}
                                  className="flex items-center gap-2 w-full px-2.5 py-1.5 rounded-lg text-left text-slate-700 dark:text-zinc-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-800 dark:hover:text-emerald-300 transition-colors cursor-pointer"
                                >
                                  <Coins className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                                  <span>Rates</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setOpenActionMenuId(null);
                                    handleOpenEdit(c);
                                  }}
                                  className="flex items-center gap-2 w-full px-2.5 py-1.5 rounded-lg text-left text-slate-700 dark:text-zinc-300 hover:bg-slate-100 dark:hover:bg-[#1c1c24] transition-colors cursor-pointer"
                                >
                                  <Edit2 className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                                  <span>Edit</span>
                                </button>
                              </div>
                            </PopoverContent>
                          </Popover>
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    {searchQuery || selectedCountry !== "All"
                      ? "No contractors match the selected filter criteria."
                      : "No contractors registered."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {totalContractorPages > 1 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-2 border-t border-slate-200 dark:border-[#24242e] bg-slate-50/50 dark:bg-[#14141a]">
              <p className="text-xs text-slate-500 dark:text-zinc-400">
                Showing <strong className="text-slate-900 dark:text-white">{(contractorPage - 1) * contractorPageSize + 1}</strong> to{" "}
                <strong className="text-slate-900 dark:text-white">{Math.min(contractorPage * contractorPageSize, filteredContractors.length)}</strong> of{" "}
                <strong className="text-slate-900 dark:text-white">{filteredContractors.length}</strong> agencies
              </p>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={contractorPage <= 1}
                  onClick={() => setContractorPage((p) => Math.max(1, p - 1))}
                  className="h-7 px-2.5 text-xs rounded-lg border-slate-200 dark:border-[#2a2a35]"
                >
                  <ChevronLeft className="h-3 w-3 mr-1" />
                  Previous
                </Button>
                <span className="text-xs text-slate-600 dark:text-zinc-400 px-2 font-mono">
                  {contractorPage} / {totalContractorPages}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={contractorPage >= totalContractorPages}
                  onClick={() => setContractorPage((p) => Math.min(totalContractorPages, p + 1))}
                  className="h-7 px-2.5 text-xs rounded-lg border-slate-200 dark:border-[#2a2a35]"
                >
                  Next
                  <ChevronRight className="h-3 w-3 ml-1" />
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>

      {/* ------------------------------------------------------------- */}
      {/* Modal 1: Add Contractor Agency Modal                           */}
      {/* ------------------------------------------------------------- */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-[#26262d] bg-white dark:bg-[#16161b] p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-[#222227]">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Add Contractor Agency</h3>
                <p className="text-xs text-slate-400">Register a partner agency with optional contact person, WhatsApp, and email.</p>
              </div>
              <button
                onClick={() => setIsAddModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitAdd} className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <Label htmlFor="company_name" className="text-xs font-semibold">
                  Agency / Company Name <span className="text-rose-500">*</span>
                </Label>
                <Input
                  id="company_name"
                  required
                  placeholder="e.g., Al-Qureshi Recruitment Agency"
                  value={formData.company_name}
                  onChange={(e) => setFormData({ ...formData, company_name: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="con_country" className="text-xs font-semibold">
                    Country <span className="text-rose-500">*</span>
                  </Label>
                  <Select
                    id="con_country"
                    required
                    value={formData.country}
                    onChange={(e) => setFormData({ ...formData, country: e.target.value })}
                    className="h-10 text-xs font-medium"
                  >
                    {registeredCountries.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="con_person" className="text-xs font-semibold">
                    Contact Person
                  </Label>
                  <Input
                    id="con_person"
                    placeholder="e.g., Hamza Adil"
                    value={formData.contact_person}
                    onChange={(e) => setFormData({ ...formData, contact_person: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="con_phone" className="text-xs font-semibold">
                    Phone / Office
                  </Label>
                  <Input
                    id="con_phone"
                    placeholder="+966 50 123 4567"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="con_whatsapp" className="text-xs font-semibold">
                    WhatsApp Number
                  </Label>
                  <Input
                    id="con_whatsapp"
                    placeholder="+966 50 123 4567"
                    value={formData.whatsapp}
                    onChange={(e) => setFormData({ ...formData, whatsapp: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="con_email" className="text-xs font-semibold">
                  Contact Email
                </Label>
                <Input
                  id="con_email"
                  type="email"
                  placeholder="contact@agency.sa"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-[#222227]">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsAddModalOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={addContractorMutation.isPending}
                  className="bg-emerald-900 hover:bg-emerald-950 text-white font-medium"
                >
                  {addContractorMutation.isPending ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Saving...
                    </>
                  ) : (
                    "Save Contractor Agency"
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* Modal 2: Edit Contractor Agency Modal                          */}
      {/* ------------------------------------------------------------- */}
      {editingContractor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-[#26262d] bg-white dark:bg-[#16161b] p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-[#222227]">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Edit Contractor Agency</h3>
                <p className="text-xs text-slate-400">Update agency details for {editingContractor.name}.</p>
              </div>
              <button
                onClick={() => setEditingContractor(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-zinc-200 p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitEdit} className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <Label htmlFor="edit_contractor_name" className="text-xs font-semibold">
                  Agency Name <span className="text-rose-500">*</span>
                </Label>
                <Input
                  id="edit_contractor_name"
                  required
                  value={editFormData.contractor_name}
                  onChange={(e) => setEditFormData({ ...editFormData, contractor_name: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="edit_country" className="text-xs font-semibold">
                    Country <span className="text-rose-500">*</span>
                  </Label>
                  <Select
                    id="edit_country"
                    required
                    value={editFormData.country}
                    onChange={(e) => setEditFormData({ ...editFormData, country: e.target.value })}
                    className="h-10 text-xs font-medium"
                  >
                    {Array.from(
                      new Set([
                        ...registeredCountries,
                        ...(editFormData.country && editFormData.country.trim() ? [editFormData.country.trim()] : []),
                      ])
                    ).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="edit_person" className="text-xs font-semibold">
                    Contact Person
                  </Label>
                  <Input
                    id="edit_person"
                    value={editFormData.contact_person}
                    onChange={(e) => setEditFormData({ ...editFormData, contact_person: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label htmlFor="edit_phone" className="text-xs font-semibold">
                    Phone / Office
                  </Label>
                  <Input
                    id="edit_phone"
                    value={editFormData.phone}
                    onChange={(e) => setEditFormData({ ...editFormData, phone: e.target.value })}
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor="edit_whatsapp" className="text-xs font-semibold">
                    WhatsApp
                  </Label>
                  <Input
                    id="edit_whatsapp"
                    value={editFormData.whatsapp}
                    onChange={(e) => setEditFormData({ ...editFormData, whatsapp: e.target.value })}
                  />
                </div>
              </div>

              <div className="space-y-1">
                <Label htmlFor="edit_email" className="text-xs font-semibold">
                  Agency Contact Email
                </Label>
                <Input
                  id="edit_email"
                  type="email"
                  value={editFormData.email}
                  onChange={(e) => setEditFormData({ ...editFormData, email: e.target.value })}
                  placeholder="e.g. agency@example.com"
                  className="font-mono text-xs"
                />
                <p className="text-[10px] text-slate-400">Agency contact email address.</p>
              </div>

              <div className="space-y-1">
                <Label htmlFor="edit_comm_mgr" className="text-xs font-semibold">
                  Communication Manager
                </Label>
                <Input
                  id="edit_comm_mgr"
                  placeholder="Manager email / name"
                  value={editFormData.communication_manager}
                  onChange={(e) => setEditFormData({ ...editFormData, communication_manager: e.target.value })}
                />
              </div>

              <div className="space-y-1">
                <Label htmlFor="edit_notes" className="text-xs font-semibold">
                  Agency Notes / Special Terms
                </Label>
                <Input
                  id="edit_notes"
                  placeholder="Additional remarks or agency notes"
                  value={editFormData.notes}
                  onChange={(e) => setEditFormData({ ...editFormData, notes: e.target.value })}
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100 dark:border-[#222227]">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setEditingContractor(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={updateContractorMutation.isPending}
                  className="bg-emerald-800 hover:bg-emerald-900 text-white font-medium"
                >
                  {updateContractorMutation.isPending ? (
                    <>
                      <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> Saving...
                    </>
                  ) : (
                    "Save Changes"
                  )}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ------------------------------------------------------------- */}
      {/* Modal 4: Contractor Default Commission Rates Matrix           */}
      {/* ------------------------------------------------------------- */}
      {rateMatrixContractor && (
        <ContractorRateMatrixModal
          contractor={rateMatrixContractor.name}
          contractorName={
            rateMatrixContractor.contractor_name ||
            rateMatrixContractor.company_name ||
            rateMatrixContractor.name
          }
          isOpen={Boolean(rateMatrixContractor)}
          onClose={() => setRateMatrixContractor(null)}
          onSuccess={() => {
            queryClient.invalidateQueries({ queryKey: ["contractors_v2_page"] });
          }}
        />
      )}
    </div>
  );
}
