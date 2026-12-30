import { designedPageDocument, NEWS_FRAME_SANDBOX } from "@/lib/news/designed-page";

/** A pasted design in its locked frame: no scripts, no forms. */
export function DesignedPageFrame({ html, title, className }: { html: string; title: string; className?: string }) {
  return <iframe title={title} sandbox={NEWS_FRAME_SANDBOX} srcDoc={designedPageDocument(html)} referrerPolicy="no-referrer" className={className} />;
}
