// LP-17: Home page text kept in a content file so it can be changed without code changes.

export const HOME_CONTENT = {
  brandName: "The Teaching Studio",
  instituteName: "Heritage Institute of Technology, Kolkata",
  instituteShort: "HITK Pilot Edition",
  hero: {
    shlokaLine1: "गुरुर्ब्रह्मा गुरुर्विष्णुः गुरुर्देवो महेश्वरः ।",
    shlokaLine2: "गुरुः साक्षात् परं ब्रह्म तस्मै श्री गुरवे नमः ॥",
    shlokaMeaning:
      "Gurur Brahmā Gurur Viṣṇuḥ Gurur Devo Maheśvaraḥ, Guruḥ Sākṣāt Paraṃ Brahma Tasmai Śrī Gurave Namaḥ — The teacher is Brahmā, the teacher is Viṣṇu, the teacher is Maheśvara; the teacher is the Supreme itself. Salutations to that revered teacher.",
    headline: "Let the teacher enlighten.",
    subline: "Teach more. Document less.",
    description:
      "The all-in-one teaching studio for HITK faculty and students — it takes over the NBA and NAAC documentation while you teach: live class assessment, AI class notes and automatic CO–PO attainment, aligned with NEP 2020, NBA and NAAC.",
  },
  alignmentBadges: [
    "Aligned with NEP 2020",
    "Built for NBA SAR",
    "Supports NAAC metrics 2.6.1, 2.6.2",
    "Follows AICTE Examination Reform (Bloom’s levels)",
  ],
  strengths: [
    {
      title: "Live class assessment that cannot be faked",
      summary: "Rotating signed QR codes, device binding and instant projector feedback for every theory and lab group.",
      tint: "sky",
    },
    {
      title: "Every question tagged to CO and Bloom’s level",
      summary: "Shared Assessment Framework enforces AICTE’s 40% LOCQ cap and builds live CO × Band blueprints automatically.",
      tint: "sage",
    },
    {
      title: "AI class notes in your own teaching style",
      summary: "Slide-synced lecture audio and bilingual transcripts turned into teacher-approved class notes.",
      tint: "lavender",
    },
    {
      title: "Learner tracking and remedial work",
      summary: "FC/FW/CC/CW speed-accuracy profiles spot struggling students early and assign targeted CO-level practice.",
      tint: "peach",
    },
    {
      title: "Question papers and NBA course file in one click",
      summary: "Generate balanced question papers, CO–PO–PSO attainment sheets and full NBA course files without re-typing.",
      tint: "butter",
    },
    {
      title: "Student data protected (DPDP-ready, data in India)",
      summary: "Hosted in Supabase Mumbai with row-level security, consent tracking and zero student data sent to Gemini.",
      tint: "sage",
    },
  ] as const,
  howItWorks: [
    { step: "1. Plan", text: "Upload syllabus, extract COs and map the lesson plan." },
    { step: "2. Teach", text: "Present slides, record audio and share study materials." },
    { step: "3. Assess", text: "Run live Continuous Assessment, tests, assignments and rubrics." },
    { step: "4. Analyse", text: "Compute CO–PO attainment and FC/FW/CC/CW learner profiles." },
    { step: "5. Improve", text: "Deliver targeted remedial sets and close curriculum gaps." },
  ],
  alignmentTable: [
    {
      framework: "NEP 2020",
      asksFor:
        "Assessment that shifts from summative, rote-based testing to regular, formative and competency-based assessment testing higher-order skills (para 4.34).",
      howSupported:
        "Short live assessments after every class; every question tagged with a Bloom’s level; LOCQ capped at 40% and HOCQ share rising by year.",
    },
    {
      framework: "NEP 2020",
      asksFor: "Holistic and multidisciplinary higher education (Ch. 11–12) and effective use of technology.",
      howSupported:
        "Learner tracking, remedial work, course/group forums with teacher badges, AI question generation and class notes with teacher approval.",
    },
    {
      framework: "NBA (SAR Tier-I)",
      asksFor:
        "Quality of question papers from outcomes and learning-levels perspective (2.2.2), CO/PO attainment and actions taken.",
      howSupported:
        "Tagging rules and live blueprint; automatic CO, PO and PSO attainment from question-wise marks; gap register and one-click NBA course file.",
    },
    {
      framework: "NAAC",
      asksFor: "Learning outcomes integrated into assessment (2.6.1) and attainment of POs and COs evaluated (2.6.2).",
      howSupported:
        "The same tagged assessments and attainment sheets serve as institution-level evidence with zero duplicate entry.",
    },
    {
      framework: "AICTE Examination Reform Policy",
      asksFor: "Question papers balanced across Bloom’s levels, with no more than 40% weightage for lower-order questions.",
      howSupported: "Enforced automatically on every test, paper and assignment before publishing (AF-4).",
    },
  ],
  holisticStudents: [
    { area: "Thinking skills", help: "Questions across Bloom’s levels, with higher-order share rising each year.", gain: "Their own Bloom’s skill profile improving semester by semester." },
    { area: "Regular feedback", help: "Results after every class, with explanations.", gain: "Where they went wrong, the same day." },
    { area: "Help when falling behind", help: "Remedial work matched to the CO and level they missed.", gain: "Practice set for exactly what they missed." },
    { area: "Collaboration", help: "Course and group forums, accepted answers and teacher badges.", gain: "Badges for helpful, rigorous contributions." },
    { area: "Self-paced learning", help: "Materials, class notes, lecture audio and Ask my course.", gain: "Help any time, from their own teacher’s material." },
    { area: "Discipline & integrity", help: "Presence checks, fair live assessments and copying checks.", gain: "A fair system where effort counts." },
    { area: "Family involvement", help: "Monthly progress reports to parents, with student consent.", gain: "Shared progress at home." },
  ],
  roleTabs: {
    teacher: {
      label: "For Teachers",
      benefits: [
        "Set up academic years, courses, COs and lesson plans in minutes.",
        "Run live Continuous Assessment with rotating QR codes and instant item analysis.",
        "Export NBA course files, question papers and self-appraisal reports with one click.",
      ],
    },
    student: {
      label: "For Students",
      benefits: [
        "Join live class assessments on any phone with instant feedback and explanations.",
        "Track your own CO mastery, Bloom’s skill profile and response-time habits.",
        "Access teacher-approved class notes, materials and Ask my course anytime.",
      ],
    },
    institute: {
      label: "For HITK Administration",
      benefits: [
        "View department-wide slow/fast learner lists and cross-subject trends.",
        "Maintain Programme Articulation Matrix, stakeholder surveys and gap register.",
        "Run at ₹0/month on free-tier infrastructure with full DPDP & OWASP ASVS L2 safeguards.",
      ],
    },
  },
  faqs: [
    {
      q: "Who can create an account?",
      a: "Only HITK teachers, students, heads of department, NBA/NAAC coordinators and institute admins with an HITK email address.",
    },
    {
      q: "How do I install The Teaching Studio on my phone?",
      a: "Open the site in Chrome (Android) or Safari (iPhone/iPad) and choose ‘Add to Home Screen’. Android users can also install the APK for full screen-pinning during live assessments.",
    },
    {
      q: "Where are my lecture files and recordings stored?",
      a: "Large files, slides, scans and lecture audio stay in each teacher’s own Google Drive (with narrow drive.file permission). Only structured academic records live in the Mumbai PostgreSQL database.",
    },
    {
      q: "Is student data sent to Google Gemini?",
      a: "Never. Student-written content is never sent to Gemini; only teaching material is used with Gemini, and student data is protected with AES-256 encryption and row-level security.",
    },
    {
      q: "Does it work if classroom internet is slow?",
      a: "Yes. The app is a Progressive Web App cached on your device, and live assessments automatically fall back from Realtime to lightweight polling when needed.",
    },
    {
      q: "How do marks reach NBA and NAAC files?",
      a: "Every question is tagged with a CO and Bloom’s level at creation time. Marks are stored question-wise so CO, PO and PSO attainment sheets are computed automatically.",
    },
  ],
};
