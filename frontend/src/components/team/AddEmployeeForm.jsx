import React, { useState } from "react";
import { teamService } from "@/services";
import { UptoButton, UptoCard, UptoInput, UptoSelect } from "@/components/UI/UptoHooks";
import { toast } from "sonner";

const EMPTY = { name: "", email: "", mobile: "", employeeId: "", password: "", role: "MEMBER" };

const FIELDS = [
  { key: "name", label: "Full name", minLength: 2 },
  { key: "email", label: "Email address", type: "email" },
  { key: "mobile", label: "Phone number", type: "tel", minLength: 7, maxLength: 20 },
  { key: "employeeId", label: "Employee ID", minLength: 2, maxLength: 50 },
  { key: "password", label: "Password (min 8 characters)", type: "password", minLength: 8 },
];

export default function AddEmployeeForm({ canCreateAdmin, onAdded }) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await teamService.createEmployee(form);
      toast.success(`${form.name} added`);
      setForm(EMPTY);
      await onAdded();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <UptoCard>
      <form onSubmit={submit} className="space-y-3">
        {FIELDS.map(({ key, ...props }) => (
          <UptoInput key={key} {...props} value={form[key]} onChange={set(key)} autoComplete="new-password" required />
        ))}
        <UptoSelect label="Role" value={form.role} onChange={set("role")}>
          {canCreateAdmin && <option value="ADMIN">Admin</option>}
          <option value="MEMBER">Member</option>
          <option value="VIEWER">Viewer</option>
        </UptoSelect>
        <UptoButton type="submit" className="w-full" disabled={saving}>
          {saving ? "Adding..." : "Add employee"}
        </UptoButton>
      </form>
    </UptoCard>
  );
}
