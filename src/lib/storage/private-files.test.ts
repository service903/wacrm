import { describe, expect, it } from "vitest";
import {
  isPrivateFileUrl,
  objectPathFromSegments,
  pathBelongsToAccount,
  privateFileUrl,
  safeNextPath,
} from "./private-files";

describe("private files", () => {
  it("builds the CRM link for an object path", () => {
    expect(privateFileUrl("account-abc/inbound/123-passport.pdf")).toBe(
      "/api/files/account-abc/inbound/123-passport.pdf",
    );
  });

  it("round-trips route segments", () => {
    expect(objectPathFromSegments(["account-abc", "inbound", "a%20b.pdf"])).toBe(
      "account-abc/inbound/a b.pdf",
    );
  });

  it("rejects unsafe segments", () => {
    expect(objectPathFromSegments(["account-abc", ".."])).toBeNull();
    expect(objectPathFromSegments(["account-abc", "a%2Fb"])).toBeNull();
    expect(objectPathFromSegments(["account-abc"])).toBeNull();
    expect(objectPathFromSegments(undefined)).toBeNull();
  });

  it("only matches the owning account folder", () => {
    expect(pathBelongsToAccount("account-abc/inbound/x.pdf", "abc")).toBe(true);
    expect(pathBelongsToAccount("account-xyz/inbound/x.pdf", "abc")).toBe(false);
    expect(pathBelongsToAccount("account-abcd/x.pdf", "abc")).toBe(false);
  });

  it("recognises relative and absolute private links", () => {
    expect(isPrivateFileUrl("/api/files/account-a/x.pdf")).toBe(true);
    expect(isPrivateFileUrl("https://crm.example.com/api/files/account-a/x.pdf")).toBe(true);
    expect(isPrivateFileUrl("https://x.supabase.co/storage/v1/object/public/chat-media/a.png")).toBe(false);
  });

  it("only allows same-site paths after login", () => {
    expect(safeNextPath("/api/files/account-a/x.pdf")).toBe("/api/files/account-a/x.pdf");
    expect(safeNextPath("//evil.example.com")).toBeNull();
    expect(safeNextPath("/\\evil.example.com")).toBeNull();
    expect(safeNextPath("https://evil.example.com")).toBeNull();
    expect(safeNextPath(null)).toBeNull();
  });
});
