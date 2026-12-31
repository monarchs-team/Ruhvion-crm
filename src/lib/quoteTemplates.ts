/** The quotation texts a company starts with. They can change them in the CRM. */
export const DEFAULT_QUOTE_TEMPLATES: Record<
  "OVERVIEW" | "FULL_QUOTE" | "DETAILED_QUOTE",
  {
    docType: string;
    title: string;
    headerNote: string;
    scopeIncludes: string;
    scopeExcludes: string;
    paymentTerms: string;
    deliveryAssumptions: string;
    termsConditions: string;
  }
> = {
  OVERVIEW: {
    docType: "QUOTE_OVERVIEW",
    title: "Overview Quotation (Default)",
    headerNote: "Executive commercial summary for proposed scope of works.",
    scopeIncludes: "Supply, fabrication, and standard installation as per agreed summary scope.",
    scopeExcludes: "Civil works, municipality permits, and third-party authority approvals unless specified.",
    paymentTerms: "50% Advance with PO / 50% Upon Completion",
    deliveryAssumptions: "Standard lead time 2–3 weeks from PO & drawing approval.",
    termsConditions: "1. Quotation valid for 30 days from issue date.\n2. Prices are in AED excluding VAT unless stated.",
  },
  FULL_QUOTE: {
    docType: "QUOTE_FULL",
    title: "Full Quote Template (Default)",
    headerNote: "Complete commercial offer with itemized pricing, inclusions, exclusions, and payment schedule.",
    scopeIncludes: "1. Engineering & shop drawings submission.\n2. Material procurement, fabrication & surface finish.\n3. Delivery to site, installation & testing.",
    scopeExcludes: "1. Civil foundation, dewatering & MEP main connections.\n2. Craneage / scaffolding unless itemized.\n3. Municipality or Civil Defense fees.",
    paymentTerms: "40% Advance with LPO / 40% Against Delivery / 20% Upon Handover",
    deliveryAssumptions: "Mobilization within 7 working days of LPO & site readiness confirmation.",
    termsConditions: "1. Validity: 30 days from quotation date.\n2. Any variation in site dimensions or scope will be priced separately.\n3. Site access, power & water to be provided by client.",
  },
  DETAILED_QUOTE: {
    docType: "QUOTE_DETAILED",
    title: "Detailed Quote Proposal (Default)",
    headerNote: "Comprehensive multi-section technical & commercial proposal with full specifications, BOQ schedule, assumptions, and terms.",
    scopeIncludes: "1. Site verification, technical submittals & shop drawings.\n2. Material sourcing with mill/test certificates.\n3. Workshop fabrication, QA/QC inspection & protective coating.\n4. Site delivery, erection, commissioning & handover dossier.",
    scopeExcludes: "1. Substructure/civil works, excavation & waterproofing.\n2. Main power supply, earthing & third-party lab testing.\n3. Authority NOCs, gate passes & night-work permits.\n4. Delays due to site non-availability.",
    paymentTerms: "30% Advance on LPO / 30% On Material Readiness / 30% Progressive Installation / 10% Final Handover",
    deliveryAssumptions: "Engineering: 1 week · Fabrication: 2–4 weeks · Installation: as per site schedule. Uninterrupted site access assumed during normal working hours.",
    termsConditions: "1. Validity: 30 calendar days.\n2. Force Majeure: Delivery timelines extend proportionally for events beyond contractor control.\n3. Warranty: 12 months workmanship warranty from handover date.\n4. Retention, if applicable, subject to mutual agreement.",
  },
};

const STANDARD_SCOPES = new Set(Object.values(DEFAULT_QUOTE_TEMPLATES).map((t) => t.scopeIncludes));

/** The text every company starts with says nothing about the job. */
export const isStandardScope = (text?: string | null): boolean => STANDARD_SCOPES.has(String(text ?? "").trim());
