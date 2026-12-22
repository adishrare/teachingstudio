/**
 * The two sample questions shown on the instructions page, so a student knows how each kind looks and is answered.
 * They are fixed text, belong to no course, and are used ONLY on that page: the exam screen never imports this file.
 */
export const SAMPLE_OBJECTIVE = {
  text: "Which of these is the SI unit of electric current?",
  options: ["Volt", "Ampere", "Ohm", "Coulomb"],
  how: "Choose one option and press Submit. Only one option is correct.",
} as const;
export const SAMPLE_DESCRIPTIVE = {
  text: "State Ohm's law and write it as an equation, naming each symbol.",
  how: "Type your answer in the box, as steps or key points, and press Submit. Write what you would write in an examination.",
} as const;
