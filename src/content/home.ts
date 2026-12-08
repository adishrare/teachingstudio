// LP-17: Home page text kept in a content file so it can be changed without code changes.
// Kept deliberately short: the page states the promise, four strengths, the semester flow and
// the accreditation fit — nothing else.

export const HOME_CONTENT = {
  brandName: "EduLoom",
  descriptor: "Education · Integration",
  identity: "Weaving Intelligence into Education",
  hero: {
    shlokaLine1: "गुरुर्ब्रह्मा गुरुर्विष्णुः गुरुर्देवो महेश्वरः ।",
    shlokaLine2: "गुरुः साक्षात् परं ब्रह्म तस्मै श्री गुरवे नमः ॥",
    shlokaMeaning:
      "The teacher is Brahmā, the teacher is Viṣṇu, the teacher is Maheśvara; the teacher is the Supreme itself. Salutations to that revered teacher.",
    headline: "Let the teacher enlighten.",
    subline: "Teach more. Document less.",
    description:
      "Live class assessment, CO–PO attainment and NBA–NAAC evidence, produced from the teaching you already do.",
  },
  // NEP 2020, Part II (Higher Education), paragraph 10.4: quoted word for word.
  nep: {
    quote:
      "Colleges will be encouraged, mentored, supported, and incentivized to gradually attain the minimum benchmarks required for each level of accreditation.",
    source: "National Education Policy 2020",
    reference: "Part II · Clause 10.4",
    sourceUrl: "https://static.pib.gov.in/WriteReadData/userfiles/NEP_Final_English_0.pdf",
    point:
      "Each level of accreditation asks for evidence: outcome-tagged assessment, CO–PO attainment, course files. EduLoom builds that evidence from everyday teaching, so a college climbs the benchmarks class by class instead of file by file.",
  },
  // Shown as a hub with five satellites: keep each title short and each line to one sentence.
  hub: "Your semester, woven together",
  strengths: [
    {
      title: "Assessment that cannot be faked",
      text: "A rotating QR code on every question, one device per student, timed on the server.",
    },
    {
      title: "Every mark tagged to a CO and Bloom’s level",
      text: "Attainment calculates itself, from every quiz, test and assignment.",
    },
    {
      title: "Accreditation files without retyping",
      text: "Course files, CO–PO attainment sheets and gap analysis, straight from your classes.",
    },
    {
      title: "Every learner seen early",
      text: "Speed and accuracy profiles show who needs help in which CO.",
    },
    {
      title: "Leave the SAR for us",
      text: "The evidence your Self-Assessment Report asks for is already organised by course, CO and PO.",
    },
  ],
  flow: [
    { step: "Plan", text: "Syllabus, COs and lesson plan" },
    { step: "Teach", text: "Slides, recordings and class notes" },
    { step: "Assess", text: "Live checks, tests and assignments" },
    { step: "Analyse", text: "CO–PO attainment and learner profiles" },
    { step: "Improve", text: "Remedial work and closing gaps" },
  ],
  alignment: [
    { name: "NEP 2020", text: "Regular, competency-based assessment of higher-order skills" },
    { name: "NBA", text: "Outcome-tagged question papers and CO–PO attainment" },
    { name: "NAAC", text: "Evidence for metrics 2.6.1 and 2.6.2: outcomes and their attainment" },
    { name: "AICTE", text: "Bloom’s-level balance enforced on every paper" },
  ],
  closing: {
    title: "Start this semester with your own course.",
    action: "Log in with your institute account",
  },
};
