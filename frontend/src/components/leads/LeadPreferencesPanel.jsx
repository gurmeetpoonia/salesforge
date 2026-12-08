import React, { useEffect, useState } from "react";
import {
  Sparkles,
  Plus,
  X,
  MapPin,
  Save,
  ChevronDown,
  ChevronUp,
  AlertCircle,
  CheckCircle2,
  Clock,
} from "lucide-react";
import { toast } from "sonner";
import { leadService } from "@/services";
import { UptoButton as Button } from "@/components/UI/UptoHooks";

const MAX_ROLES = 5;
const MAX_ROLE_LENGTH = 60;
const MAX_LOCATION_LENGTH = 80;
const UNSAFE_CHARS_RE = /[\x00-\x1F\x7F<>]/;

const normalizeText = (value) => String(value || "").trim().replace(/\s+/g, " ");

const validateRoleValue = (raw, existingRoles) => {
  const cleaned = normalizeText(raw);
  if (!cleaned) return { error: "Enter a role before adding." };
  if (UNSAFE_CHARS_RE.test(cleaned)) {
    return { error: "Roles cannot contain control characters or HTML brackets (< >)." };
  }
  if (cleaned.length > MAX_ROLE_LENGTH) {
    return { error: `Each role must be ${MAX_ROLE_LENGTH} characters or fewer.` };
  }
  if (existingRoles.some((r) => r.toLowerCase() === cleaned.toLowerCase())) {
    return { error: `"${cleaned}" is already in your list.` };
  }
  if (existingRoles.length >= MAX_ROLES) {
    return { error: `You can add up to ${MAX_ROLES} roles.` };
  }
  return { value: cleaned, error: "" };
};

const validateLocationValue = (raw) => {
  const cleaned = normalizeText(raw);
  if (UNSAFE_CHARS_RE.test(cleaned)) {
    return { error: "Location cannot contain control characters or HTML brackets (< >)." };
  }
  if (cleaned.length > MAX_LOCATION_LENGTH) {
    return { error: `Location must be ${MAX_LOCATION_LENGTH} characters or fewer.` };
  }
  return { value: cleaned, error: "" };
};

const samePrefs = (a, b) => {
  if (!a || !b) return false;
  if (normalizeText(a.location) !== normalizeText(b.location)) return false;
  const rA = a.roles || [];
  const rB = b.roles || [];
  if (rA.length !== rB.length) return false;
  return rA.every((role, i) => role === rB[i]);
};

/**
 * Self-contained "What leads do you want?" preferences panel for Auto Find Leads.
 * Manages per-user roles (up to 5, rotated 1 per 3-hour slot) and optional location.
 */
export default function LeadPreferencesPanel({
  darkMode = false,
  initialPreferences = null,
  nextSearchLabel = "",
  onSaved,
}) {
  const [roles, setRoles] = useState([]);
  const [roleInput, setRoleInput] = useState("");
  const [location, setLocation] = useState("");
  const [savedSnapshot, setSavedSnapshot] = useState({ roles: [], location: "" });
  const [loading, setLoading] = useState(initialPreferences === null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  const [expanded, setExpanded] = useState(true);

  // Sync if parent passes loaded preferences; otherwise load directly from the API.
  useEffect(() => {
    if (initialPreferences !== null) {
      const next = {
        roles: Array.isArray(initialPreferences.roles) ? initialPreferences.roles : [],
        location: typeof initialPreferences.location === "string" ? initialPreferences.location : "",
      };
      setRoles(next.roles);
      setLocation(next.location);
      setSavedSnapshot(next);
      setExpanded(next.roles.length === 0);
      setLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const res = await leadService.getFindPreferences();
        if (cancelled) return;
        const next = {
          roles: Array.isArray(res?.roles) ? res.roles : [],
          location: typeof res?.location === "string" ? res.location : "",
        };
        setRoles(next.roles);
        setLocation(next.location);
        setSavedSnapshot(next);
        setExpanded(next.roles.length === 0);
      } catch (err) {
        if (!cancelled) setError(err?.message || "Could not load lead preferences.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialPreferences]);

  const handleAddRole = () => {
    setError("");
    setJustSaved(false);
    const { value, error: err } = validateRoleValue(roleInput, roles);
    if (err) {
      setError(err);
      return;
    }
    setRoles((prev) => [...prev, value]);
    setRoleInput("");
  };

  const handleRemoveRole = (index) => {
    setError("");
    setJustSaved(false);
    setRoles((prev) => prev.filter((_, idx) => idx !== index));
  };

  const handleRoleKeyDown = (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleAddRole();
    }
  };

  const handleSave = async () => {
    setError("");
    setJustSaved(false);

    // If the user typed a role in the input box and clicked Save directly, include it.
    let nextRoles = [...roles];
    if (normalizeText(roleInput)) {
      const { value, error: roleErr } = validateRoleValue(roleInput, nextRoles);
      if (roleErr) {
        setError(roleErr);
        return;
      }
      nextRoles = [...nextRoles, value];
    }

    const { value: cleanedLocation, error: locErr } = validateLocationValue(location);
    if (locErr) {
      setError(locErr);
      return;
    }

    setSaving(true);
    try {
      const saved = await leadService.saveFindPreferences({
        roles: nextRoles,
        location: cleanedLocation,
      });
      const normalized = {
        roles: Array.isArray(saved?.roles) ? saved.roles : nextRoles,
        location: typeof saved?.location === "string" ? saved.location : cleanedLocation,
      };
      setRoles(normalized.roles);
      setLocation(normalized.location);
      setRoleInput("");
      setSavedSnapshot(normalized);
      setJustSaved(true);
      if (normalized.roles.length > 0) setExpanded(false);
      toast.success(
        normalized.roles.length > 0
          ? "Lead preferences saved"
          : "Lead preferences cleared"
      );
      if (onSaved) onSaved(normalized);
    } catch (err) {
      const msg = err?.message || "Could not save preferences.";
      setError(msg);
      toast.error(msg);
    } finally {
      setSaving(false);
    }
  };

  const isDirty =
    Boolean(normalizeText(roleInput)) ||
    !samePrefs({ roles, location }, savedSnapshot);

  const shellClass = darkMode
    ? "border-white/10 bg-slate-900/55 text-slate-100"
    : "border-white/70 bg-white/65 text-slate-800";
  const inputClass = darkMode
    ? "border-slate-700 bg-slate-950/70 text-slate-100 placeholder:text-slate-500 focus:border-teal-400"
    : "border-slate-200 bg-white/90 text-slate-900 placeholder:text-slate-400 focus:border-[#00b5ad]";
  const mutedText = darkMode ? "text-slate-400" : "text-slate-500";
  const chipClass = darkMode
    ? "border-teal-500/30 bg-teal-500/15 text-teal-200"
    : "border-teal-200 bg-teal-50 text-teal-800";

  return (
    <div
      className={`mb-4 rounded-2xl border p-4 shadow-sm backdrop-blur-xl transition-all ${shellClass}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#00b5ad]/15 text-[#00b5ad]">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <h4 className="text-sm font-semibold leading-tight">
              What leads do you want?
            </h4>
            {!expanded && (
              <p className={`mt-0.5 text-xs ${mutedText}`}> {savedSnapshot.roles.length > 0 ? ( <> {savedSnapshot.roles.join(" · ")} {savedSnapshot.location ? ` · ${savedSnapshot.location}` : ""}
                  </>
                ) : (
                  "Set the roles you want, then Discover will run automatically."
                )}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!loading && savedSnapshot.roles.length === 0 && (
            <span className="rounded-full border border-amber-300/60 bg-amber-50 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-300">
              Not set
            </span>
          )}
          {!loading && savedSnapshot.roles.length > 0 && (
            <span className="rounded-full border border-teal-300/60 bg-teal-50 px-2.5 py-0.5 text-[11px] font-medium text-teal-700 dark:border-teal-500/30 dark:bg-teal-950/40 dark:text-teal-300">
              {savedSnapshot.roles.length}/{MAX_ROLES} {savedSnapshot.roles.length === 1 ? "role" : "roles"}
            </span>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
              darkMode
                ? "border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {expanded ? (
              <>
                Hide <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                Edit <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </button>
        </div>
      </div>

      {!expanded && nextSearchLabel && (
        <p className={`mt-2 flex items-center gap-1.5 text-xs ${mutedText}`}> <Clock className="h-3.5 w-3.5 text-[#00b5ad]" /> <span>{nextSearchLabel}</span> </p> )}  {expanded && ( <div className="mt-3 space-y-3 border-t border-slate-200/60 pt-3 dark:border-white/10"> {loading ? ( <p className={`text-xs ${mutedText}`}>Loading your lead preferences...</p>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                {/* Role input + Add button */}
                <div className="md:col-span-7">
                  <label className={`mb-1 block text-xs font-medium ${mutedText}`}> Roles to discover ({roles.length}/{MAX_ROLES}) </label> <div className="flex gap-2"> <input type="text" value={roleInput} onChange={(e) => { setRoleInput(e.target.value); if (error) setError(""); if (justSaved) setJustSaved(false); }} onKeyDown={handleRoleKeyDown} maxLength={MAX_ROLE_LENGTH} disabled={saving || roles.length >= MAX_ROLES} placeholder={ roles.length >= MAX_ROLES ? `Maximum ${MAX_ROLES} roles reached`
                          : "e.g. Python Developer, Full-stack Developer, C++"
                      }
                      className={`flex-1 rounded-xl border px-3 py-2 text-sm outline-none transition ${inputClass}`}
                    />
                    <Button
                      type="button"
                      onClick={handleAddRole}
                      disabled={saving || roles.length >= MAX_ROLES || !normalizeText(roleInput)}
                      className="inline-flex items-center gap-1 bg-slate-700 text-white hover:bg-slate-600 disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" />
                      Add
                    </Button>
                  </div>
                </div>

                {/* Location input */}
                <div className="md:col-span-5">
                  <label className={`mb-1 block text-xs font-medium ${mutedText}`}>
                    Location (optional)
                  </label>
                  <div className="relative">
                    <MapPin className={`pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 ${mutedText}`} />
                    <input
                      type="text"
                      value={location}
                      onChange={(e) => {
                        setLocation(e.target.value);
                        if (error) setError("");
                        if (justSaved) setJustSaved(false);
                      }}
                      maxLength={MAX_LOCATION_LENGTH}
                      disabled={saving}
                      placeholder="e.g. Hyderabad, India"
                      className={`w-full rounded-xl border py-2 pl-9 pr-3 text-sm outline-none transition ${inputClass}`}
                    />
                  </div>
                </div>
              </div>

              {/* Role chips */}
              {roles.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {roles.map((role, index) => (
                    <span
                      key={`${role.toLowerCase()}-${index}`}
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium ${chipClass}`} > <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#00b5ad]/20 text-[10px] font-bold text-[#00b5ad]"> {index + 1} </span> <span>{role}</span> <button type="button" onClick={() => handleRemoveRole(index)} disabled={saving} aria-label={`Remove ${role}`}
                        className="rounded-full p-0.5 transition hover:bg-black/10 dark:hover:bg-white/10"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className={`text-xs ${mutedText}`}> Set the roles you want, then Discover will run automatically. </p> )}  {/* Inline validation / API error */} {error && ( <p className="flex items-center gap-1.5 text-xs font-medium text-rose-500"> <AlertCircle className="h-3.5 w-3.5 shrink-0" /> <span>{error}</span> </p> )}  {/* Footer actions */} <div className="flex flex-wrap items-center justify-between gap-2 pt-1"> <p className={`text-[11px] ${mutedText}`}>
                  Auto-discover rotates 1 role every 3 hours using the free LinkedIn engine.
                </p>
                <div className="flex items-center gap-2">
                  {justSaved && !isDirty && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Saved
                    </span>
                  )}
                  <Button
                    type="button"
                    onClick={handleSave}
                    disabled={saving || !isDirty}
                    className="inline-flex items-center gap-1.5 bg-[#00b5ad] text-white hover:bg-[#2dd4bf] disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {saving ? "Saving..." : "Save preferences"}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}