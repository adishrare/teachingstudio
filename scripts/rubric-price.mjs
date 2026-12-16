// How small a credit price can rubric scoring carry? Prints the cost of one batch of answers at several Groq price points.
// Usage: node scripts/rubric-price.mjs [fx=85] [creditRupees=0.86]
const fx = Number(process.argv[2] ?? 85);          // rupees per US dollar (the Control setting ai_usd_inr)
const credit = Number(process.argv[3] ?? 0.86);    // rupee value of one credit: the cheapest student pack, 129 rupees for 150 credits
const BATCH = 15;                                  // answers per credit (RUBRIC_BATCH in assignment-ai)
const SHARED_IN = 780;                             // rules + question + model answer + rubric, sent once per batch
const PER_ANSWER_IN = 300;                         // one answer of about 220 words
const PER_ANSWER_OUT = 250;                        // marks and a comment (about 60) plus the model's own reasoning (about 190)
const rates = [
  ["Groq free tier (today)", 0, 0],
  ["gpt-oss-20b", 0.075, 0.30],
  ["gpt-oss-120b (listed price)", 0.15, 0.60],
  ["gpt-oss-120b (reported Dec 2026 rise)", 0.33, 0.71],
  ["Llama 3.3 70B", 0.59, 0.79],
];
const inTok = SHARED_IN + BATCH * PER_ANSWER_IN, outTok = BATCH * PER_ANSWER_OUT;
console.log(`One batch = ${BATCH} answers: ${inTok} input tokens, ${outTok} output tokens. 1 USD = Rs ${fx}; 1 credit = Rs ${credit}\n`);
console.log("Model".padEnd(40), "Rs/batch".padStart(9), "Rs/answer".padStart(10), "% of 1 credit".padStart(14), "answers per credit at cost".padStart(28));
for (const [name, i, o] of rates) {
  const rs = ((inTok * i + outTok * o) / 1e6) * fx;
  console.log(name.padEnd(40), rs.toFixed(3).padStart(9), (rs / BATCH).toFixed(4).padStart(10), `${((rs / credit) * 100).toFixed(0)}%`.padStart(14), (rs > 0 ? Math.floor(credit / (rs / BATCH)) : "no limit").toString().padStart(28));
}
