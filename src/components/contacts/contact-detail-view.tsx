'use client';

import { useState, useEffect, useCallback } from 'react';
import { createClient } from '@/lib/supabase/client';
import { addContactTag, deleteContactTag } from '@/lib/contacts/tag-api';
import { NewTagInput } from './new-tag-input';
import { useAuth } from '@/hooks/use-auth';
import { toast } from 'sonner';
import type { Contact, Tag, ContactTag, ContactNote, CustomField, ContactCustomValue, Deal, MessageTemplate } from '@/types';
import {
  TemplatePicker,
  type TemplateSendValues,
} from '@/components/inbox/template-picker';
import { QuickChatButton } from '@/components/quick-chat/quick-chat';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from '@/components/ui/sheet';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';
import { ContactFormResponses } from './contact-form-responses';
import { ContactAdSource } from './contact-ad-source';
import { ContactDocuments } from './contact-documents';
import { ContactStudents } from '@/components/school/contact-students';
import { ContactDeals } from './contact-deals';
import { ContactDocumentButtons } from './contact-document-buttons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Phone,
  MessageCircle,
  Mail,
  Building2,
  Copy,
  Check,
  GripHorizontal, Loader2,
  Plus,
  Trash2,
  Save,
  X,
  LayoutTemplate,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { planCustomValueWrites } from '@/lib/contacts/custom-value-writes';
import {
  addressChanges,
  addressFormFrom,
  addressProblem,
  EMPTY_ADDRESS,
  type ContactAddressForm,
} from '@/lib/contacts/address';
import { CompanyNameInput } from '@/components/companies/company-name-input';
import { isValidEmail } from '@/lib/email/address';
import { ContactAddressFields } from './contact-address-fields';
import { contactHandle } from '@/lib/whatsapp/wa-identity';
import { parseInternationalPhone } from '@/lib/whatsapp/phone-utils';

import { formatPhoneDisplay } from "@/lib/phone/format";
import { EmailDialog } from '@/components/email/email-dialog';
import { ContactTasks } from '@/components/tasks/contact-tasks';
import { RecordAppointments } from '@/components/appointments/record-appointments';
import { AskReviewButton } from '@/components/reviews/ask-review-button';
interface ContactDetailViewProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  contactId: string | null;
  onUpdated: () => void;
}

export function ContactDetailView({
  open,
  onOpenChange,
  contactId,
  onUpdated,
}: ContactDetailViewProps) {
  const t = useTranslations('Contacts.detailView');
  const tAddress = useTranslations('ContactAddress');
  const [editAddress, setEditAddress] = useState<ContactAddressForm>(EMPTY_ADDRESS);
  const supabase = createClient();
  const { accountId } = useAuth();

  const [contact, setContact] = useState<Contact | null>(null);
  const [loading, setLoading] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState(false);

  // On a computer the window can be dragged sideways by its top strip,
  // to see the list behind it. Counted from the right edge.
  const [shift, setShift] = useState(0);
  function startDrag(e: React.PointerEvent<HTMLDivElement>) {
    const panel = e.currentTarget.closest<HTMLElement>('[data-slot="sheet-content"]');
    // Phones: no room to move it.
    if (!panel || !window.matchMedia('(min-width: 640px)').matches) return;
    e.preventDefault();
    const gap = parseFloat(getComputedStyle(panel).marginRight) || 0;
    const max = Math.max(0, window.innerWidth - panel.offsetWidth - 2 * gap);
    const from = e.clientX + shift;
    const move = (ev: PointerEvent) => setShift(Math.min(max, Math.max(0, from - ev.clientX)));
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }

  // Send template - lets the business initiate (or re-open) a conversation
  // with this contact by sending an approved template. The send route
  // find-or-creates the conversation, so no inbound message is required.
  const [templatePickerOpen, setTemplatePickerOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [sendingTemplate, setSendingTemplate] = useState(false);

  // Details tab
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editWa, setEditWa] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editCompany, setEditCompany] = useState('');
  const [editPosition, setEditPosition] = useState('');
  const onWhatsApp = Boolean(contact?.phone || contact?.whatsapp_phone || contact?.wa_user_id);
  const [savingDetails, setSavingDetails] = useState(false);

  // Tags tab
  const [allTags, setAllTags] = useState<Tag[]>([]);
  const [contactTagIds, setContactTagIds] = useState<string[]>([]);
  const [savingTags, setSavingTags] = useState(false);

  // Notes tab
  const [notes, setNotes] = useState<ContactNote[]>([]);
  const [newNote, setNewNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [loadingNotes, setLoadingNotes] = useState(false);

  // Custom fields tab
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [customValues, setCustomValues] = useState<Record<string, string>>({});
  const [savingCustom, setSavingCustom] = useState(false);
  const [loadingCustom, setLoadingCustom] = useState(false);

  // Deals tab
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loadingDeals, setLoadingDeals] = useState(false);

  const fetchContact = useCallback(async () => {
    if (!contactId) return;
    setLoading(true);

    const { data } = await supabase
      .from('contacts')
      .select('*')
      .eq('id', contactId)
      .single();

    if (data) {
      setContact(data);
      setEditName(data.name ?? '');
      setEditPhone(data.phone);
      setEditWa(data.whatsapp_phone ?? '');
      setEditEmail(data.email ?? '');
      setEditCompany(data.company ?? '');
      setEditPosition(data.job_position ?? '');
      setEditAddress(addressFormFrom(data));
    }
    setLoading(false);
  }, [contactId, supabase]);

  const fetchTags = useCallback(async () => {
    if (!contactId) return;

    const [tagsRes, contactTagsRes] = await Promise.all([
      supabase.from('tags').select('*').order('name'),
      supabase.from('contact_tags').select('tag_id').eq('contact_id', contactId),
    ]);

    if (tagsRes.data) setAllTags(tagsRes.data);
    if (contactTagsRes.data) {
      setContactTagIds(contactTagsRes.data.map((ct) => ct.tag_id));
    }
  }, [contactId, supabase]);

  const fetchNotes = useCallback(async () => {
    if (!contactId) return;
    setLoadingNotes(true);

    const { data } = await supabase
      .from('contact_notes')
      .select('*')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });

    if (data) setNotes(data);
    setLoadingNotes(false);
  }, [contactId, supabase]);

  const fetchCustomFields = useCallback(async () => {
    if (!contactId) return;
    setLoadingCustom(true);

    const [fieldsRes, valuesRes] = await Promise.all([
      supabase.from('custom_fields').select('*').order('field_name'),
      supabase
        .from('contact_custom_values')
        .select('*')
        .eq('contact_id', contactId),
    ]);

    if (fieldsRes.data) setCustomFields(fieldsRes.data);
    if (valuesRes.data) {
      const map: Record<string, string> = {};
      valuesRes.data.forEach((v) => {
        map[v.custom_field_id] = v.value ?? '';
      });
      setCustomValues(map);
    }
    setLoadingCustom(false);
  }, [contactId, supabase]);

  const fetchDeals = useCallback(async () => {
    if (!contactId) return;
    setLoadingDeals(true);
    const { data } = await supabase
      .from('deals')
      .select('*, stage:pipeline_stages(*), contact:contacts(*)')
      .eq('contact_id', contactId)
      .order('created_at', { ascending: false });
    setDeals((data ?? []) as Deal[]);
    setLoadingDeals(false);
  }, [contactId, supabase]);

  useEffect(() => {
    if (open && contactId) {
      fetchContact();
      fetchTags();
      fetchNotes();
      fetchCustomFields();
      fetchDeals();
    }
  }, [open, contactId, fetchContact, fetchTags, fetchNotes, fetchCustomFields, fetchDeals]);

  async function copyPhone() {
    if (!contact) return;
    await navigator.clipboard.writeText(contactHandle(contact));
    setCopiedPhone(true);
    setTimeout(() => setCopiedPhone(false), 2000);
  }

  async function saveDetails() {
    if (!contactId) return;
    // Someone known only by email has no number, and neither does a contact
    // WhatsApp gave us without one.
    if (!editPhone.trim() && !editEmail.trim() && !contact?.wa_user_id) {
      toast.error(t('toastPhoneOrEmail'));
      return;
    }
    if (editEmail.trim() && editEmail.trim() !== (contact?.email ?? '') && !isValidEmail(editEmail.trim())) {
      toast.error(t('toastEmailInvalid'));
      return;
    }

    // Same rule as the create form: a changed number must start with `+`
    // and a country code (issue #586). Unchanged numbers - including the
    // digits-only form the inbound webhook stores - are left alone so a
    // name/email edit is never blocked by the phone field.
    const phoneChanged = editPhone.trim() !== (contact?.phone ?? '');
    if (editPhone.trim() && phoneChanged && !parseInternationalPhone(editPhone)) {
      toast.error(t('toastPhoneNeedsCountryCode'));
      return;
    }
    const waChanged = editWa.trim() !== (contact?.whatsapp_phone ?? '');
    if (waChanged && editWa.trim() && !parseInternationalPhone(editWa)) {
      toast.error(t('toastWhatsappNeedsCountryCode'));
      return;
    }

    const problem = addressProblem(editAddress);
    if (problem) {
      toast.error(tAddress(`problem.${problem}`));
      return;
    }

    setSavingDetails(true);
    const { error } = await supabase
      .from('contacts')
      .update({
        name: editName.trim() || null,
        phone: editPhone.trim(),
        ...(waChanged ? { whatsapp_phone: editWa.trim() || null } : {}),
        email: editEmail.trim() || null,
        company: editCompany.trim() || null,
        ...(editPosition.trim() !== (contact?.job_position ?? '') ? { job_position: editPosition.trim() || null } : {}),
        ...addressChanges(contact, editAddress),
        updated_at: new Date().toISOString(),
      })
      .eq('id', contactId);

    if (error) {
      toast.error(t('toastUpdateFailed'));
    } else {
      toast.success(t('toastUpdated'));
      fetchContact();
      onUpdated();
    }
    setSavingDetails(false);
  }

  async function toggleTag(tagId: string) {
    if (!contactId) return;
    setSavingTags(true);

    const isSelected = contactTagIds.includes(tagId);

    try {
      if (isSelected) {
        await deleteContactTag(contactId, tagId);
        setContactTagIds((prev) => prev.filter((id) => id !== tagId));
      } else {
        await addContactTag(contactId, tagId);
        setContactTagIds((prev) => [...prev, tagId]);
      }
      onUpdated();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('toastUpdateFailed'));
    }
    setSavingTags(false);
  }

  async function addNote() {
    if (!contactId || !newNote.trim()) return;
    setSavingNote(true);

    const {
      data: { session },
    } = await supabase.auth.getSession();
    const user = session?.user;
    if (!user || !accountId) {
      toast.error(t('toastNotAuthenticated'));
      setSavingNote(false);
      return;
    }

    const { error } = await supabase.from('contact_notes').insert({
      contact_id: contactId,
      account_id: accountId,
      user_id: user.id,
      note_text: newNote.trim(),
    });

    if (error) {
      toast.error(t('toastNoteAddFailed'));
    } else {
      setNewNote('');
      fetchNotes();
      toast.success(t('toastNoteAdded'));
    }
    setSavingNote(false);
  }

  async function deleteNote(noteId: string) {
    const { error } = await supabase
      .from('contact_notes')
      .delete()
      .eq('id', noteId);

    if (error) {
      toast.error(t('toastNoteDeleteFailed'));
    } else {
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      toast.success(t('toastNoteDeleted'));
    }
  }

  async function saveCustomFields() {
    if (!contactId) return;
    setSavingCustom(true);

    try {
      const { upserts, clearedFieldIds } = planCustomValueWrites(
        contactId,
        customValues
      );

      if (upserts.length > 0) {
        const { error } = await supabase
          .from('contact_custom_values')
          .upsert(upserts, { onConflict: 'contact_id,custom_field_id' });
        if (error) throw error;
      }

      if (clearedFieldIds.length > 0) {
        const { error } = await supabase
          .from('contact_custom_values')
          .delete()
          .eq('contact_id', contactId)
          .in('custom_field_id', clearedFieldIds);
        if (error) throw error;
      }

      toast.success(t('toastCustomFieldsSaved'));
    } catch {
      toast.error(t('toastCustomFieldsFailed'));
    }
    setSavingCustom(false);
  }

  async function handleSendTemplate(
    template: MessageTemplate,
    values: TemplateSendValues,
  ) {
    if (!contactId) return;
    setSendingTemplate(true);
    try {
      const res = await fetch('/api/whatsapp/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // No conversation_id - the route find-or-creates one for this
          // contact, mirroring the inbox template-send payload otherwise.
          contact_id: contactId,
          message_type: 'template',
          template_name: template.name,
          template_language: template.language,
          template_message_params: {
            body: values.body,
            headerText: values.headerText,
            buttonParams: values.buttonParams,
            headerMediaUrl: values.headerMediaUrl,
          },
          template_params: values.body,
        }),
      });

      const payload = await res.json().catch(() => ({}));
      if (!res.ok) {
        const reason = payload?.error || `HTTP ${res.status}`;
        toast.error(t('toastTemplateFailed', { reason }));
        return;
      }

      toast.success(t('toastTemplateSent', { name: template.name }));
    } catch (err) {
      const reason = err instanceof Error ? err.message : t('networkError');
      toast.error(t('toastTemplateFailed', { reason }));
    } finally {
      setSendingTemplate(false);
    }
  }

  function getInitials(name?: string | null) {
    if (!name) return '?';
    return name
      .split(' ')
      .map((w) => w[0])
      .join('')
      .toUpperCase()
      .slice(0, 2);
  }

  return (
    <>
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        style={{ right: shift }}
        // No blur, so the list stays readable beside the window.
        overlayClassName="supports-backdrop-filter:backdrop-blur-none"
        closeClassName="app-sidebar top-1.5 right-2 text-foreground"
        className="bg-popover border-border text-popover-foreground w-full gap-0 p-0 sm:max-w-xl data-[side=right]:sm:max-w-xl data-[side=right]:lg:max-w-2xl"
      >
        <div
          data-sheet-band=""
          onPointerDown={startDrag}
          onDoubleClick={() => setShift(0)}
          className="app-sidebar flex h-10 shrink-0 select-none items-center justify-center bg-card text-xs font-semibold text-foreground sm:cursor-move"
        >
          <span className="hidden items-center gap-1.5 sm:flex">
            <GripHorizontal className="size-4" />
            {t('dragToMove')}
          </span>
        </div>
        {loading || !contact ? (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            <Loader2 className="size-6 animate-spin text-primary" />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Header */}
            <SheetHeader className="p-4 border-b border-border/50">
              <div className="flex items-center gap-3">
                <Avatar className="size-12 bg-muted border border-border">
                  <AvatarFallback className="bg-primary/10 text-primary text-sm font-medium">
                    {getInitials(contact.name)}
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <SheetTitle className="text-popover-foreground truncate">
                    {contact.name || t('unnamed')}
                  </SheetTitle>
                  <SheetDescription className="text-muted-foreground text-xs mt-0.5">
                    {t('contactDetailsDesc')}
                  </SheetDescription>
                  <div className="flex flex-wrap items-center gap-3 mt-1.5 text-xs text-muted-foreground">
                    {contactHandle(contact) && (
                    <button
                      onClick={copyPhone}
                      className="flex items-center gap-1 hover:text-primary transition-colors cursor-pointer"
                    >
                      <Phone className="size-3" />
                      {formatPhoneDisplay(contactHandle(contact))}
                      {copiedPhone ? (
                        <Check className="size-3 text-primary" />
                      ) : (
                        <Copy className="size-3" />
                      )}
                    </button>
                    )}
                    {contact.whatsapp_phone && (
                      <span className="flex items-center gap-1" title={t('whatsappNumber')}>
                        <MessageCircle className="size-3" />
                        {formatPhoneDisplay(contact.whatsapp_phone)}
                      </span>
                    )}
                    {contact.email && (
                      <span className="flex items-center gap-1">
                        <Mail className="size-3" />
                        {contact.email}
                      </span>
                    )}
                    {contact.company && (
                      <span className="flex items-center gap-1">
                        <Building2 className="size-3" />
                        <span>
                          {contact.company_id ? (
                            <Link
                              href={`/contacts?view=companies&company=${contact.company_id}`}
                              onClick={() => onOpenChange(false)}
                              className="text-primary underline underline-offset-2"
                            >
                              {contact.company}
                            </Link>
                          ) : (
                            contact.company
                          )}
                          {contact.job_position && `, ${contact.job_position}`}
                        </span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {/* Nobody to message on WhatsApp without a number. */}
                {onWhatsApp && (
                  <>
                    <Button
                      size="sm"
                      onClick={() => setTemplatePickerOpen(true)}
                      disabled={sendingTemplate}
                      className="bg-primary text-primary-foreground hover:bg-primary/90"
                    >
                      {sendingTemplate ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <LayoutTemplate className="size-4" />
                      )}
                      {t('sendTemplateBtn')}
                    </Button>
                    <QuickChatButton
                      variant="text"
                      className="border border-border"
                      target={{ contactId: contact.id }}
                      onBeforeOpen={() => onOpenChange(false)}
                    />
                  </>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEmailOpen(true)}
                >
                  <Mail className="size-4" />
                  {t('emailBtn')}
                </Button>
                <EmailDialog
                  open={emailOpen}
                  onOpenChange={setEmailOpen}
                  target={{ contactId: contact.id }}
                />
                <ContactDocumentButtons contact={contact} />
                {onWhatsApp && <AskReviewButton contactIds={[contact.id]} />}
              </div>
            </SheetHeader>

            {/* Tabs */}
            <Tabs defaultValue="details" className="flex-1 flex flex-col min-h-0">
              <TabsList className="mx-4 mt-3 flex w-auto flex-wrap justify-start gap-1 rounded-lg bg-muted/50 p-1 group-data-horizontal/tabs:h-auto">
                <TabsTrigger
                  value="details"
                  className="h-7 flex-none px-3 text-muted-foreground data-active:bg-background data-active:text-primary"
                >
                  {t('tabs.details')}
                </TabsTrigger>
                <TabsTrigger
                  value="tags"
                  className="h-7 flex-none px-3 text-muted-foreground data-active:bg-background data-active:text-primary"
                >
                  {t('tabs.tags')}
                </TabsTrigger>
                <TabsTrigger
                  value="notes"
                  className="h-7 flex-none px-3 text-muted-foreground data-active:bg-background data-active:text-primary"
                >
                  {t('tabs.notes')}
                </TabsTrigger>
                <TabsTrigger
                  value="custom"
                  className="h-7 flex-none px-3 text-muted-foreground data-active:bg-background data-active:text-primary"
                >
                  {t('tabs.custom')}
                </TabsTrigger>
                <TabsTrigger
                  value="deals"
                  className="h-7 flex-none px-3 text-muted-foreground data-active:bg-background data-active:text-primary"
                >
                  {t('tabs.deals')}
                </TabsTrigger>
                <TabsTrigger
                  value="tasks"
                  className="h-7 flex-none px-3 text-muted-foreground data-active:bg-background data-active:text-primary"
                >
                  {t('tabs.tasks')}
                </TabsTrigger>
                <TabsTrigger
                  value="appointments"
                  className="h-7 flex-none px-3 text-muted-foreground data-active:bg-background data-active:text-primary"
                >
                  {t('tabs.appointments')}
                </TabsTrigger>
              </TabsList>

              {/* Details Tab */}
              <TabsContent value="details" className="flex-1 overflow-y-auto px-4 py-3">
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">{t('name')}</Label>
                    <Input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">
                      {t('phone')}
                    </Label>
                    <Input
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">{t('whatsappIfDifferent')}</Label>
                    <Input
                      value={editWa}
                      onChange={(e) => setEditWa(e.target.value)}
                      placeholder={t('whatsappPlaceholder')}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">{t('email')}</Label>
                    <Input
                      value={editEmail}
                      onChange={(e) => setEditEmail(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label className="text-muted-foreground text-xs">{t('company')}</Label>
                    <CompanyNameInput
                      id="cd-company"
                      value={editCompany}
                      onChange={setEditCompany}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="cd-position" className="text-muted-foreground text-xs">{t('position')}</Label>
                    <Input
                      id="cd-position"
                      maxLength={100}
                      value={editPosition}
                      onChange={(e) => setEditPosition(e.target.value)}
                      className="bg-muted border-border text-foreground h-8 text-sm"
                    />
                  </div>
                  <ContactAddressFields idPrefix="cd" value={editAddress} onChange={setEditAddress} />
                  <Button
                    onClick={saveDetails}
                    disabled={savingDetails}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground w-full"
                    size="sm"
                  >
                    {savingDetails ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Save className="size-3.5" />
                    )}
                    {t('saveChangesBtn')}
                  </Button>
                </div>
                {contactId && <ContactAdSource contactId={contactId} />}
                {contactId && <ContactStudents contactId={contactId} />}
                {contactId && <ContactDocuments contactId={contactId} />}
                {contactId && <ContactFormResponses contactId={contactId} />}
              </TabsContent>

              {/* Tags Tab */}
              <TabsContent value="tags" className="flex-1 overflow-y-auto px-4 py-3">
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground">
                    {t('tagsTab.clickTagDesc')}
                  </p>
                  {allTags.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      {t('tagsTab.noTagsAvailable')}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {allTags.map((tag) => {
                        const selected = contactTagIds.includes(tag.id);
                        return (
                          <button
                            key={tag.id}
                            onClick={() => toggleTag(tag.id)}
                            disabled={savingTags}
                            aria-pressed={selected}
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors cursor-pointer ${
                              selected
                                ? 'border-primary bg-primary font-bold text-primary-foreground shadow-sm'
                                : 'font-medium border-border bg-background text-foreground hover:bg-muted'
                            }`}
                            // An applied tag is filled solid with a tick, so it
                            // is unmistakable; the others show their colour dot.
                          >
                            {selected ? (
                              <Check className="size-3.5" strokeWidth={3.5} />
                            ) : (
                              <span
                                aria-hidden
                                className="size-2 rounded-full"
                                style={{ backgroundColor: tag.color }}
                              />
                            )}
                            {tag.name}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <NewTagInput
                    existingTags={allTags}
                    onCreated={(tag) => {
                      setAllTags((prev) =>
                        prev.some((x) => x.id === tag.id)
                          ? prev
                          : [...prev, tag].sort((a, b) => a.name.localeCompare(b.name)),
                      );
                      if (!contactTagIds.includes(tag.id)) void toggleTag(tag.id);
                    }}
                  />
                  <div className="flex justify-end">
                    <Button onClick={() => onOpenChange(false)} disabled={savingTags}>
                      {savingTags && <Loader2 className="size-4 animate-spin" />}
                      {t('tagsTab.done')}
                    </Button>
                  </div>
                </div>
              </TabsContent>

              {/* Notes Tab */}
              <TabsContent value="notes" className="flex-1 flex flex-col min-h-0 px-4 py-3">
                <div className="space-y-2 mb-3">
                  <Textarea
                    value={newNote}
                    onChange={(e) => setNewNote(e.target.value)}
                    placeholder={t('notesTab.placeholder')}
                    className="bg-muted border-border text-foreground placeholder:text-muted-foreground min-h-[60px] text-sm resize-none"
                  />
                  <Button
                    onClick={addNote}
                    disabled={!newNote.trim() || savingNote}
                    className="bg-primary hover:bg-primary/90 text-primary-foreground"
                    size="sm"
                  >
                    {savingNote ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Plus className="size-3.5" />
                    )}
                    {t('notesTab.save')}
                  </Button>
                </div>

                <div className="flex-1 overflow-y-auto space-y-2">
                  {loadingNotes ? (
                    <div className="flex items-center justify-center py-8">
                      <Loader2 className="size-5 animate-spin text-muted-foreground" />
                    </div>
                  ) : notes.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-8">
                      {t('notesTab.noNotes')}
                    </p>
                  ) : (
                    notes.map((note) => (
                      <div
                        key={note.id}
                        className="rounded-lg bg-muted/50 border border-border/50 p-3 group"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm text-muted-foreground whitespace-pre-wrap flex-1">
                            {note.note_text}
                          </p>
                          <button
                            onClick={() => deleteNote(note.id)}
                            className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-red-400 transition-all cursor-pointer shrink-0"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        </div>
                        <p className="text-xs text-muted-foreground mt-1.5">
                          {new Date(note.created_at).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </p>
                      </div>
                    ))
                  )}
                </div>
              </TabsContent>

              {/* Custom Fields Tab */}
              <TabsContent value="custom" className="flex-1 overflow-y-auto px-4 py-3">
                {loadingCustom ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="size-5 animate-spin text-muted-foreground" />
                  </div>
                ) : customFields.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">
                    {t('noCustomFields')}
                  </p>
                ) : (
                  <div className="space-y-3">
                    {customFields.map((field) => (
                      <div key={field.id} className="space-y-1.5">
                        <Label className="text-muted-foreground text-xs capitalize">
                          {field.field_name}
                        </Label>
                        <Input
                          value={customValues[field.id] ?? ''}
                          onChange={(e) =>
                            setCustomValues((prev) => ({
                              ...prev,
                              [field.id]: e.target.value,
                            }))
                          }
                          placeholder={t('enterCustomField', { name: field.field_name })}
                          className="bg-muted border-border text-foreground h-8 text-sm placeholder:text-muted-foreground"
                        />
                      </div>
                    ))}
                    <Button
                      onClick={saveCustomFields}
                      disabled={savingCustom}
                      className="bg-primary hover:bg-primary/90 text-primary-foreground w-full"
                      size="sm"
                    >
                      {savingCustom ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Save className="size-3.5" />
                      )}
                      {t('saveCustomFieldsBtn')}
                    </Button>
                  </div>
                )}
              </TabsContent>

              {/* Deals Tab */}
              <TabsContent value="deals" className="flex-1 overflow-y-auto px-4 py-3">
                <ContactDeals contact={contact} deals={deals} loading={loadingDeals} onChanged={fetchDeals} />
              </TabsContent>

              {/* Tasks Tab */}
              <TabsContent value="tasks" className="flex-1 overflow-y-auto px-4 py-3">
                <ContactTasks contact={{ id: contact.id, name: contact.name ?? null, phone: contact.phone ?? null }} />
              </TabsContent>

              {/* Appointments Tab */}
              <TabsContent value="appointments" className="flex-1 overflow-y-auto px-4 py-3">
                <RecordAppointments contact={{ id: contact.id, name: contact.name ?? null, phone: contact.phone ?? null }} />
              </TabsContent>
            </Tabs>
          </div>
        )}
      </SheetContent>
    </Sheet>
    <TemplatePicker
      open={templatePickerOpen}
      onOpenChange={setTemplatePickerOpen}
      onSelect={handleSendTemplate}
      contact={contact}
    />
    </>
  );
}
