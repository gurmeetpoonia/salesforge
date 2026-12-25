import React, { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, CheckCircle2, Loader2, MessageSquare, ShieldAlert } from "lucide-react";
import { suppressionService } from "@/services";

const COMPLAINT_REASONS = [
  { id: "unsolicited_spam", label: "Unsolicited or spam email" },
  { id: "spam_folder", label: "Email landed in my spam folder" },
  { id: "too_frequent", label: "Receiving too many emails" },
  { id: "irrelevant_content", label: "Content is not relevant to me" },
  { id: "no_permission", label: "I never signed up for these emails" },
  { id: "other", label: "Other issue" },
];

export default function ReportSpam() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const [status, setStatus] = useState("loading");
  const [email, setEmail] = useState("");
  const [category, setCategory] = useState("unsolicited_spam");
  const [details, setDetails] = useState("");
  const [validationError, setValidationError] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      if (!token) {
        setError("Missing complaint token. Please use the link from your email.");
        setStatus("error");
        return;
      }
      try {
        const result = await suppressionService.validateComplaintToken(token);
        if (!active) return;
        setEmail(result?.email || "");
        setStatus("ready");
      } catch (err) {
        if (!active) return;
        setError(err?.message || "This complaint link is invalid or expired.");
        setStatus("error");
      }
    })();
    return () => { active = false; };
  }, [token]);

  const selectedReasonLabel =
    COMPLAINT_REASONS.find((r) => r.id === category)?.label || category;

  const submit = async (e) => {
    e.preventDefault();
    const trimmedDetails = details.trim();
    if (category === "other" && trimmedDetails.length < 5) {
      setValidationError("Please describe your issue (at least 5 characters).");
      return;
    }

    setValidationError("");
    setStatus("submitting");
    setError("");
    try {
      const result = await suppressionService.confirmComplaint(token, {
        category: selectedReasonLabel,
        details: trimmedDetails,
      });
      if (result?.email) setEmail(result.email);
      setStatus("success");
    } catch (err) {
      setError(err?.message || "Unable to submit your complaint.");
      setStatus("error");
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12 dark:bg-slate-950">
      <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-8 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {(status === "loading" || status === "submitting") && (
          <div className="py-6 text-center">
            <Loader2 className="mx-auto h-10 w-10 animate-spin text-teal-600" />
            <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
              {status === "submitting" ? "Submitting your complaint..." : "Validating link..."}
            </p>
          </div>
        )}

        {status === "ready" && (
          <form onSubmit={submit} className="space-y-5">
            <div className="text-center">
              <ShieldAlert className="mx-auto h-10 w-10 text-red-500" />
              <h1 className="mt-3 text-xl font-bold text-slate-900 dark:text-white">
                Submit a complaint
              </h1>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
                Tell us what went wrong with the email sent to{" "}
                <strong className="text-slate-900 dark:text-white">{email}</strong>. Submitting
                will immediately stop all future campaign emails to this address.
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                What is your issue?
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {COMPLAINT_REASONS.map((opt) => {
                  const active = category === opt.id;
                  return (
                    <label
                      key={opt.id}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-medium transition ${
                        active
                          ? "border-red-500 bg-red-50 text-red-700 dark:border-red-500/70 dark:bg-red-950/30 dark:text-red-300"
                          : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-300"
                      }`}
                    >
                      <input
                        type="radio"
                        name="complaintReason"
                        value={opt.id}
                        checked={active}
                        onChange={() => {
                          setCategory(opt.id);
                          setValidationError("");
                        }}
                        className="accent-red-600"
                      />
                      <span>{opt.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div>
              <label
                htmlFor="complaint-details"
                className="mb-1.5 flex items-center justify-between text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
              >
                <span className="inline-flex items-center gap-1.5">
                  <MessageSquare className="h-3.5 w-3.5" />
                  Describe your issue {category === "other" ? "(required)" : "(optional)"}
                </span>
                <span className="font-normal normal-case text-slate-400">
                  {details.length}/1000
                </span>
              </label>
              <textarea
                id="complaint-details"
                rows={4}
                maxLength={1000}
                value={details}
                onChange={(e) => {
                  setDetails(e.target.value);
                  if (validationError) setValidationError("");
                }}
                placeholder="Share any details about why you are filing this complaint..."
                className="w-full resize-y rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-red-500 focus:ring-2 focus:ring-red-500/20 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              {validationError && (
                <p className="mt-1 text-xs font-medium text-red-600">{validationError}</p>
              )}
            </div>

            <button
              type="submit"
              className="w-full rounded-xl bg-red-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-red-700"
            >
              Submit complaint & stop emails
            </button>
          </form>
        )}

        {status === "success" && (
          <div className="text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
            <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
              Complaint recorded
            </h1>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
              <strong>{email}</strong> has been added to the complaint suppression list. You will
              no longer receive campaign or sequence emails from us.
            </p>
            <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-left text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
              <p>
                <strong className="text-slate-800 dark:text-slate-100">Reason:</strong>{" "}
                {selectedReasonLabel}
              </p>
              {details.trim() && (
                <p className="mt-1.5 whitespace-pre-wrap">
                  <strong className="text-slate-800 dark:text-slate-100">Issue details:</strong>{" "}
                  {details.trim()}
                </p>
              )}
            </div>
          </div>
        )}

        {status === "error" && (
          <div className="text-center">
            <AlertTriangle className="mx-auto h-10 w-10 text-red-500" />
            <h1 className="mt-4 text-xl font-bold text-slate-900 dark:text-white">
              Unable to submit complaint
            </h1>
            <p className="mt-2 text-sm text-red-600">{error}</p>
            <Link to="/" className="mt-5 inline-block text-sm text-teal-600 underline">
              Return to SalesForge
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
