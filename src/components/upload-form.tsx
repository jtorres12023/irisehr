"use client";
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
export function UploadForm({
  patientId,
  insurancePolicyId,
}: {
  patientId: string;
  insurancePolicyId?: string;
}) {
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState("");
  const router = useRouter();
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    setPending(true);
    setMessage("");
    try {
      const response = await fetch("/api/documents", { method: "POST", body: new FormData(form) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Upload failed.");
      setMessage(
        "Uploaded to quarantine. Run the scanning worker to make a clean document available.",
      );
      form.reset();
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Upload failed.");
    } finally {
      setPending(false);
    }
  }
  return (
    <form className="upload-form stack" onSubmit={upload}>
      <input type="hidden" name="patientId" value={patientId} />
      {insurancePolicyId && (
        <>
          <input type="hidden" name="category" value="INSURANCE" />
          <input type="hidden" name="insurancePolicyId" value={insurancePolicyId} />
          <label className="field">
            <span>Insurance document type</span>
            <select name="insurancePurpose">
              <option value="CARD_FRONT">Insurance card — front</option>
              <option value="CARD_BACK">Insurance card — back</option>
              <option value="BENEFITS">Benefit report</option>
              <option value="AUTHORIZATION">Authorization report</option>
              <option value="OTHER">Other insurance document</option>
            </select>
          </label>
        </>
      )}
      <label className="field">
        <span>Attach a document</span>
        <input
          type="file"
          name="file"
          accept="application/pdf,image/png,image/jpeg"
          required
          disabled={pending}
        />
      </label>
      <button className="button secondary small" disabled={pending}>
        {pending ? "Uploading…" : "Upload to quarantine"}
      </button>
      {message && <p role="status">{message}</p>}
    </form>
  );
}
