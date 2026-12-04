import { describe, expect, it } from "vitest";

import { UPLOAD_LINK_SECONDS, buildFormUploads, privateObjectPath } from "./form-uploads";

const ACCOUNT = "11111111-1111-1111-1111-111111111111";
const OTHER = "22222222-2222-2222-2222-222222222222";

function fakeStorage(fail = false) {
  const calls: Array<{ bucket: string; path: string; secs: number }> = [];
  return {
    calls,
    from: (bucket: string) => ({
      createSignedUrl: async (path: string, secs: number) => {
        calls.push({ bucket, path, secs });
        return fail
          ? { data: null, error: new Error("nope") }
          : { data: { signedUrl: `https://store/${path}?token=t` }, error: null };
      },
    }),
  };
}

describe("privateObjectPath", () => {
  it("reads this account's private file links only", () => {
    expect(privateObjectPath(`https://crm.lglright.com/api/files/account-${ACCOUNT}/forms/my%20cv.pdf`, ACCOUNT)).toBe(
      `account-${ACCOUNT}/forms/my cv.pdf`,
    );
    expect(privateObjectPath(`/api/files/account-${ACCOUNT}/x.pdf`, ACCOUNT)).toBe(`account-${ACCOUNT}/x.pdf`);
    expect(privateObjectPath(`https://crm.lglright.com/api/files/account-${OTHER}/x.pdf`, ACCOUNT)).toBeNull();
    expect(privateObjectPath(`https://crm.lglright.com/api/files/account-${ACCOUNT}/../x.pdf`, ACCOUNT)).toBeNull();
    expect(privateObjectPath("https://crm.lglright.com/api/whatsapp/media/123", ACCOUNT)).toBeNull();
    expect(privateObjectPath(null, ACCOUNT)).toBeNull();
  });
});

describe("buildFormUploads", () => {
  it("adds a temporary download link to stored files", async () => {
    const storage = fakeStorage();
    const out = await buildFormUploads(storage, ACCOUNT, [
      { label: "Passport", fileName: "p.jpg", mimeType: "image/jpeg", url: `https://crm/api/files/account-${ACCOUNT}/p.jpg` },
      { label: "PAN", fileName: "pan.pdf", mimeType: "application/pdf", url: null },
      { label: "Photo", fileName: null, mimeType: null, url: "https://crm/api/whatsapp/media/9" },
    ]);
    expect(out).toEqual([
      {
        question: "Passport",
        file_name: "p.jpg",
        mime_type: "image/jpeg",
        status: "saved",
        crm_link: `https://crm/api/files/account-${ACCOUNT}/p.jpg`,
        download_url: `https://store/account-${ACCOUNT}/p.jpg?token=t`,
      },
      { question: "PAN", file_name: "pan.pdf", mime_type: "application/pdf", status: "failed", crm_link: null, download_url: null },
      { question: "Photo", file_name: null, mime_type: null, status: "saved", crm_link: "https://crm/api/whatsapp/media/9", download_url: null },
    ]);
    expect(storage.calls).toEqual([
      { bucket: "customer-files", path: `account-${ACCOUNT}/p.jpg`, secs: UPLOAD_LINK_SECONDS },
    ]);
  });

  it("keeps the CRM link when signing fails", async () => {
    const out = await buildFormUploads(fakeStorage(true), ACCOUNT, [
      { label: "CV", fileName: "cv.pdf", mimeType: null, url: `/api/files/account-${ACCOUNT}/cv.pdf` },
    ]);
    expect(out[0].download_url).toBeNull();
    expect(out[0].crm_link).toBe(`/api/files/account-${ACCOUNT}/cv.pdf`);
  });
});
