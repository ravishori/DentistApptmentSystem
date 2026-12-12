/**
 * Standard starter catalog (WP-TP-1). Codes are internal to DentalEase (not CDT/ADA codes). Prices are intentionally 0.00:
 * every clinic sets its own prices; a price of 0 is shown as "price not set" in the UI.
 */
export interface StandardProcedure { code: string; name: string; category: string; durationMins: number }

export const STANDARD_PROCEDURES: readonly StandardProcedure[] = [
  { code: 'DIA-01', name: 'Consultation / examination',        category: 'Diagnostic',  durationMins: 20 },
  { code: 'DIA-02', name: 'Intra-oral X-ray (IOPA)',           category: 'Diagnostic',  durationMins: 10 },
  { code: 'DIA-03', name: 'Panoramic X-ray (OPG)',             category: 'Diagnostic',  durationMins: 15 },
  { code: 'PRE-01', name: 'Scaling and polishing',             category: 'Preventive',  durationMins: 40 },
  { code: 'PRE-02', name: 'Fluoride application',              category: 'Preventive',  durationMins: 15 },
  { code: 'PRE-03', name: 'Pit and fissure sealant',           category: 'Preventive',  durationMins: 20 },
  { code: 'RES-01', name: 'Composite filling',                 category: 'Restorative', durationMins: 40 },
  { code: 'RES-02', name: 'Glass ionomer filling',             category: 'Restorative', durationMins: 30 },
  { code: 'RES-03', name: 'Core build-up',                     category: 'Restorative', durationMins: 40 },
  { code: 'END-01', name: 'Root canal treatment (anterior)',   category: 'Endodontics', durationMins: 60 },
  { code: 'END-02', name: 'Root canal treatment (premolar)',   category: 'Endodontics', durationMins: 60 },
  { code: 'END-03', name: 'Root canal treatment (molar)',      category: 'Endodontics', durationMins: 90 },
  { code: 'END-04', name: 'Pulpotomy',                         category: 'Endodontics', durationMins: 30 },
  { code: 'SUR-01', name: 'Simple extraction',                 category: 'Surgery',     durationMins: 30 },
  { code: 'SUR-02', name: 'Surgical extraction',               category: 'Surgery',     durationMins: 60 },
  { code: 'SUR-03', name: 'Impacted wisdom tooth removal',     category: 'Surgery',     durationMins: 75 },
  { code: 'PRO-01', name: 'Crown (porcelain fused to metal)',  category: 'Prosthodontics', durationMins: 60 },
  { code: 'PRO-02', name: 'Crown (zirconia)',                  category: 'Prosthodontics', durationMins: 60 },
  { code: 'PRO-03', name: 'Bridge (per unit)',                 category: 'Prosthodontics', durationMins: 60 },
  { code: 'PRO-04', name: 'Complete denture',                  category: 'Prosthodontics', durationMins: 60 },
  { code: 'PRO-05', name: 'Partial denture',                   category: 'Prosthodontics', durationMins: 60 },
  { code: 'IMP-01', name: 'Dental implant (fixture)',          category: 'Implants',    durationMins: 90 },
  { code: 'ORT-01', name: 'Orthodontic consultation',          category: 'Orthodontics', durationMins: 30 },
  { code: 'ORT-02', name: 'Braces / aligner treatment',        category: 'Orthodontics', durationMins: 45 },
  { code: 'PER-01', name: 'Gum treatment (deep cleaning)',     category: 'Periodontics', durationMins: 45 },
  { code: 'COS-01', name: 'Teeth whitening',                   category: 'Cosmetic',    durationMins: 60 },
  { code: 'PED-01', name: 'Paediatric filling',                category: 'Paediatric',  durationMins: 30 },
  { code: 'PED-02', name: 'Stainless steel crown',             category: 'Paediatric',  durationMins: 40 },
];
