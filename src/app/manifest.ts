import type { MetadataRoute } from "next";

/**
 * Web app manifest - makes the CRM installable ("Add to Home Screen" on
 * Android and iPhone, "Install app" in desktop Chrome / Edge). Served by
 * Next at /manifest.webmanifest and linked from every page automatically.
 *
 * Opens on the inbox: on a phone, answering chats is what people install
 * it for.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Chatzi",
    short_name: "Chatzi",
    description: "WhatsApp CRM - shared inbox, contacts, broadcasts and automations.",
    start_url: "/inbox",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#033249",
    theme_color: "#033249",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
