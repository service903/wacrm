/**
 * Starter forms for the "New form" picker. Labels respect Meta's limits
 * (see LABEL_MAX in ./definition) - templates.test.ts validates each.
 */

import type { FormCategory, FormDefinition } from "./definition";
import { itrGemDefinition } from "./itr-template";

export interface FormTemplate {
  id: string;
  name: string;
  description: string;
  category: FormCategory;
  definition: FormDefinition;
}

export const FORM_TEMPLATES: FormTemplate[] = [
  {
    id: "blank",
    name: "Blank form",
    description: "Start from scratch.",
    category: "LEAD_GENERATION",
    definition: {
      submitLabel: "Submit",
      pages: [
        {
          title: "Your details",
          fields: [
            { key: "full_name", type: "short_text", label: "Full name", required: true },
          ],
        },
      ],
    },
  },
  {
    id: "company_incorporation",
    name: "Company incorporation",
    description: "Applicant, proposed company and documents.",
    category: "LEAD_GENERATION",
    definition: {
      submitLabel: "Submit application",
      pages: [
        {
          title: "Applicant details",
          fields: [
            { key: "applicant_name", type: "short_text", label: "Applicant name", required: true },
            { key: "applicant_mobile", type: "phone", label: "Mobile number", required: true },
            { key: "applicant_email", type: "email", label: "Email", required: true },
          ],
        },
        {
          title: "Company details",
          fields: [
            { key: "company_name", type: "short_text", label: "Proposed name", required: true, helper: "Give your first choice of company name" },
            {
              key: "company_type",
              type: "dropdown",
              label: "Company type",
              required: true,
              options: ["Private Limited", "LLP", "One Person Company", "Partnership", "Proprietorship"],
            },
            { key: "business_activity", type: "long_text", label: "Business activity", required: true },
            { key: "authorised_capital", type: "number", label: "Authorised capital", required: false, helper: "In rupees" },
            { key: "office_city", type: "short_text", label: "Office city", required: true },
            { key: "office_state", type: "short_text", label: "Office state", required: true },
          ],
        },
        {
          title: "Documents",
          fields: [
            { key: "intro_documents", type: "paragraph", label: "Upload the PAN and Aadhaar of each director, and proof of the office address.", required: false },
            { key: "documents", type: "document", label: "Upload documents", required: false, helper: "PDF or photo, up to 10 files" },
            { key: "consent", type: "consent", label: "I agree that Legalright may contact me about this application", required: true },
          ],
        },
      ],
    },
  },
  {
    id: "itr_gem",
    name: "ITR details for GeM",
    description: "Last 3 years' returns, with acknowledgement and computation uploads.",
    category: "OTHER",
    definition: itrGemDefinition(new Date()),
  },
  {
    id: "pr_eligibility",
    name: "Australian PR eligibility",
    description: "Occupation, age, English and experience, with CV upload.",
    category: "LEAD_GENERATION",
    definition: {
      submitLabel: "Check my eligibility",
      pages: [
        {
          title: "About you",
          fields: [
            { key: "full_name", type: "short_text", label: "Full name", required: true },
            { key: "date_of_birth", type: "date", label: "Date of birth", required: true },
            { key: "email", type: "email", label: "Email", required: true },
            { key: "occupation", type: "short_text", label: "Occupation", required: true, helper: "Your current job title" },
          ],
        },
        {
          title: "Profile",
          fields: [
            {
              key: "experience",
              type: "single_choice",
              label: "Work experience",
              required: true,
              options: ["Less than 3 years", "3 to 5 years", "5 to 8 years", "More than 8 years"],
            },
            {
              key: "english_test",
              type: "dropdown",
              label: "English test",
              required: true,
              options: ["IELTS", "PTE", "TOEFL", "Not taken yet"],
            },
            { key: "english_score", type: "short_text", label: "Overall score", required: false, helper: "Leave empty if not taken yet" },
            {
              key: "qualification",
              type: "dropdown",
              label: "Highest education",
              required: true,
              options: ["Diploma", "Bachelor's degree", "Master's degree", "PhD", "Other"],
            },
          ],
        },
        {
          title: "Your CV",
          fields: [
            { key: "cv", type: "document", label: "Upload your CV", required: false },
          ],
        },
      ],
    },
  },
  {
    id: "visa_enquiry",
    name: "Visa enquiry",
    description: "Destination, visa type and travel date.",
    category: "LEAD_GENERATION",
    definition: {
      submitLabel: "Send enquiry",
      pages: [
        {
          title: "Visa enquiry",
          fields: [
            { key: "full_name", type: "short_text", label: "Full name", required: true },
            {
              key: "destination",
              type: "dropdown",
              label: "Destination",
              required: true,
              options: ["Australia", "Canada", "UK", "USA", "New Zealand", "Germany", "Other"],
            },
            {
              key: "visa_type",
              type: "single_choice",
              label: "Visa type",
              required: true,
              options: ["Student", "Work", "Visit", "Permanent residence", "Business"],
            },
            { key: "travel_date", type: "date", label: "Planned travel date", required: false },
            { key: "notes", type: "long_text", label: "Anything else?", required: false },
          ],
        },
      ],
    },
  },
  {
    id: "school_admission",
    name: "School admission",
    description: "Student, parents, previous school and documents.",
    category: "SIGN_UP",
    definition: {
      submitLabel: "Submit application",
      pages: [
        {
          title: "Student details",
          fields: [
            { key: "student_name", type: "short_text", label: "Student name", required: true },
            { key: "date_of_birth", type: "date", label: "Date of birth", required: true },
            { key: "gender", type: "single_choice", label: "Gender", required: true, options: ["Girl", "Boy", "Other"] },
            {
              key: "class_applied",
              type: "dropdown",
              label: "Class applied for",
              required: true,
              options: ["Pre KG", "LKG", "UKG", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"],
            },
            { key: "stream", type: "dropdown", label: "Stream (11 and 12)", required: false, options: ["Science", "Commerce", "Humanities"] },
          ],
        },
        {
          title: "Parent details",
          fields: [
            { key: "father_name", type: "short_text", label: "Father's name", required: true },
            { key: "mother_name", type: "short_text", label: "Mother's name", required: true },
            { key: "parent_mobile", type: "phone", label: "Mobile number", required: true },
            { key: "parent_email", type: "email", label: "Email", required: false },
            { key: "address", type: "long_text", label: "Home address", required: true },
            { key: "needs_bus", type: "single_choice", label: "Needs school bus", required: true, options: ["Yes", "No"] },
          ],
        },
        {
          title: "Previous school and photo",
          fields: [
            { key: "previous_school", type: "short_text", label: "Previous school", required: false, helper: "Leave blank for a first admission" },
            { key: "last_class", type: "short_text", label: "Last class passed", required: false },
            { key: "photo", type: "photo", label: "Student photo", required: false, helper: "A recent passport size photo" },
          ],
        },
        {
          title: "Documents",
          fields: [
            { key: "intro_documents", type: "paragraph", label: "Upload the birth certificate, the student's Aadhaar, a passport photo and the last report card or transfer certificate, if you have them.", required: false },
            { key: "documents", type: "document", label: "Upload documents", required: false, helper: "PDF or photo, up to 10 files" },
            { key: "consent", type: "consent", label: "I confirm these details are correct and agree that the school may contact me about this admission", required: true },
          ],
        },
      ],
    },
  },
  {
    id: "callback",
    name: "Callback request",
    description: "Name, topic and a good time to call.",
    category: "CONTACT_US",
    definition: {
      submitLabel: "Request a call",
      pages: [
        {
          title: "Request a call",
          fields: [
            { key: "full_name", type: "short_text", label: "Full name", required: true },
            { key: "topic", type: "short_text", label: "What is it about?", required: true },
            {
              key: "best_time",
              type: "single_choice",
              label: "Best time to call",
              required: true,
              options: ["Morning", "Afternoon", "Evening"],
            },
          ],
        },
      ],
    },
  },
];
