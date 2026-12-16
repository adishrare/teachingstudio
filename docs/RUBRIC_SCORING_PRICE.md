# Rubric scoring: what to charge

Rubric scoring (assignment-ai task `rubric_score`, Control operation `asg_rubric`) is optional, uses Groq only, and every mark it
suggests is a proposal the teacher must accept. Run `node scripts/rubric-price.mjs` to repeat the numbers below.

## Recommendation

**1 credit for each batch of up to 15 answers** (so a class of 100 answers costs 7 credits). One credit is the smallest charge the
credit system can make, so this is the floor per request; the batch size is what makes it small per answer. At the cheapest credit
rate (Rs 0.86), that is about **Rs 0.06 per answer**.

## Why that is safe

Assumptions for one batch of 15 answers: 5,280 input tokens (rules, question, rubric once, then about 220 words per answer) and
3,750 output tokens (marks, a comment, and the model's own reasoning). 1 USD = Rs 85 (Control setting). One credit = Rs 0.86
(the cheapest student pack, Rs 129 for 150; the teacher-credit rupee value is a business decision, see check item 83).

| Groq price point | Cost per batch | Share of 1 credit | Answers one credit could pay for at cost |
|---|---|---|---|
| Free tier (today) | Rs 0 | 0% | no limit |
| gpt-oss-20b ($0.075 / $0.30 per million) | Rs 0.13 | 15% | 99 |
| gpt-oss-120b, listed ($0.15 / $0.60) | Rs 0.26 | 30% | 49 |
| gpt-oss-120b, reported Dec 2026 rise ($0.33 / $0.71) | Rs 0.37 | 44% | 34 |
| Llama 3.3 70B ($0.59 / $0.79) | Rs 0.52 | 60% | 24 |

Even at the highest plausible price the batch costs under half a credit, so 1 credit per 15 answers leaves more than a 2x cushion.
Going to 1 credit per 25 answers would still cover cost (Rs 0.62 at the reported rise, 73% of a credit) but leaves little room if tokens
per answer are higher than assumed (long answers, a longer rubric). Answers are cut at 2,500 characters, which bounds the worst case.

## What is not certain

* Groq's prices move (the rise in December 2026 comes from one price tracker, not Groq's own page, so treat it as a warning, not a fact).
* The token counts are estimates. After the first real use, read `ai_usage` (task `asg_rubric`) for the true average and rerun the script.
* While Groq stays on its free tier the real cost is Rs 0 and the credit only protects the free allowance; Control logs the cost at Rs 0.
  When you move to a paid Groq plan, set the model's price on the Control price page so the cost log is true.
* The price is a setting in Control (operation `asg_rubric`), not code. Change it there if the numbers change.
