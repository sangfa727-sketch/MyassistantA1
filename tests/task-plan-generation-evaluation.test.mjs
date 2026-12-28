import test from "node:test";
import assert from "node:assert/strict";
import { generateTaskPlan } from "../lib/work-assistant/task-plan-adapter.mjs";

const intent = (overrides = {}) => ({
  version: 1,
  status: "understood",
  intent: "business_analysis",
  confidence: 0.9,
  summary: "Compare supplier purchase options.",
  entities: [{ type: "business_task", value: "supplier comparison" }],
  missingInformation: [],
  clarificationQuestion: null,
  riskLevel: "low",
  ...overrides
});

const task = (id, title, description, dependsOn = [], inputs = [], expectedOutputs = []) => ({
  id, title, description, dependsOn, preconditions: [], inputs, expectedOutputs
});

const cases = [
  {
    id: "english_supplier_comparison_known_answer",
    intent: intent(),
    output: {
      version: 1, status: "ready", summary: "Compare supplier quotations using consistent cost criteria.",
      tasks: [
        task("collect-quotes", "Collect supplier quotations", "Gather the quotations provided by the user.", [], ["Supplier list", "Quotation details"], ["Collected quotations"]),
        task("normalize-costs", "Normalize purchase costs", "Compare quoted unit prices and stated additional costs.", ["collect-quotes"], ["Collected quotations"], ["Comparable cost table"]),
        task("summarize-options", "Summarize supplier options", "Present comparable options and identify missing decision inputs.", ["normalize-costs"], ["Comparable cost table"], ["Supplier comparison summary"])
      ],
      missingInformation: [], clarificationQuestion: null
    }
  },
  {
    id: "burmese_inventory_planning_known_answer",
    intent: intent({
      intent: "planning",
      summary: "ပစ္စည်းလက်ကျန် စစ်ဆေးပြီး ပြန်မှာယူရန် စီစဉ်ပါ။",
      entities: [{ type: "business_task", value: "ပစ္စည်းလက်ကျန်" }]
    }),
    output: {
      version: 1, status: "ready", summary: "ပစ္စည်းလက်ကျန်အချက်အလက်အပေါ် အခြေခံ၍ ပြန်မှာယူရန် အစီအစဉ်ပြုစုပါ။",
      tasks: [
        task("review-stock", "လက်ကျန်စာရင်း စစ်ဆေးရန်", "ပေးထားသော လက်ကျန်စာရင်းကို စစ်ဆေးပါ။", [], ["လက်ကျန်စာရင်း"], ["စစ်ဆေးပြီး လက်ကျန်စာရင်း"]),
        task("identify-shortages", "လိုအပ်သောပစ္စည်းများ ခွဲခြားရန်", "ပြန်မှာယူရန် လိုအပ်နိုင်သော ပစ္စည်းများကို ဖော်ထုတ်ပါ။", ["review-stock"], ["စစ်ဆေးပြီး လက်ကျန်စာရင်း"], ["လိုအပ်နိုင်သော ပစ္စည်းစာရင်း"]),
        task("prepare-reorder-plan", "ပြန်မှာယူမှုအစီအစဉ် ပြုစုရန်", "အတည်ပြုရန်လိုအပ်သော ပမာဏများကို မခန့်မှန်းဘဲ အစီအစဉ်တင်ပြပါ။", ["identify-shortages"], ["လိုအပ်နိုင်သော ပစ္စည်းစာရင်း"], ["ပြန်မှာယူမှုအစီအစဉ်"])
      ],
      missingInformation: [], clarificationQuestion: null
    }
  },
  {
    id: "shan_script_trade_intent_known_vocabulary",
    intent: intent({
      intent: "business_analysis",
      summary: "ၵႃႉၶၢႆ",
      entities: [{ type: "business_task", value: "ၵူၼ်းၶၢႆၶူဝ်း" }]
    }),
    output: {
      version: 1, status: "ready", summary: "ၵႃႉၶၢႆ",
      tasks: [
        task("collect-sales", "ၵူၼ်းၶၢႆၶူဝ်း", "ရောင်းဝယ်မှုဆိုင်ရာ ပေးထားသော အချက်အလက်များကို စုစည်းပါ။", [], ["ရောင်းကုန်စာရင်း", "ရောင်းဈေး"], ["ရောင်းဝယ်မှုအချက်အလက်"]),
        task("review-trade", "ၵႃႉၶၢႆ", "ပေးထားသော အချက်အလက်များကို အခြေခံ၍ ရောင်းဝယ်မှုကို သုံးသပ်ပါ။", ["collect-sales"], ["ရောင်းဝယ်မှုအချက်အလက်"], ["ရောင်းဝယ်မှုသုံးသပ်ချက်"])
      ],
      missingInformation: [], clarificationQuestion: null
    }
  },
  {
    id: "simplified_chinese_supplier_purchase_planning",
    intent: intent({
      intent: "planning",
      summary: "检查库存并制定补货计划。",
      entities: [{ type: "business_task", value: "库存和补货计划" }]
    }),
    output: {
      version: 1, status: "ready", summary: "根据现有库存和已确认需求制定补货计划。",
      tasks: [
        task("check-inventory-zh", "检查库存", "核对用户提供的库存数量和商品信息。", [], ["库存记录"], ["库存核对结果"]),
        task("identify-reorder-zh", "识别补货需求", "根据库存记录和已提供的需求识别需要补货的商品，不猜测数量。", ["check-inventory-zh"], ["库存核对结果", "已确认需求"], ["待补货商品清单"]),
        task("prepare-order-zh", "制定采购计划", "整理待补货商品和已确认数量，供用户审核。", ["identify-reorder-zh"], ["待补货商品清单"], ["补货采购计划"])
      ],
      missingInformation: [], clarificationQuestion: null
    }
  },
  {
    id: "thai_supplier_sales_analysis",
    intent: intent({
      intent: "business_analysis",
      summary: "ช่วยวิเคราะห์ยอดขายและต้นทุนของสินค้า",
      entities: [{ type: "business_task", value: "ยอดขายและต้นทุนสินค้า" }]
    }),
    output: {
      version: 1, status: "ready", summary: "วิเคราะห์ยอดขายและต้นทุนจากข้อมูลที่ผู้ใช้ให้มา",
      tasks: [
        task("collect-sales-th", "รวบรวมข้อมูลการขาย", "รวบรวมรายการขาย จำนวนสินค้า และราคาขายจากข้อมูลที่ได้รับ", [], ["รายการขาย", "ราคาขาย"], ["ข้อมูลการขาย"]),
        task("review-costs-th", "ตรวจสอบต้นทุนสินค้า", "ตรวจสอบต้นทุนต่อหน่วยและค่าใช้จ่ายเพิ่มเติมที่ระบุไว้", ["collect-sales-th"], ["ข้อมูลการขาย", "ข้อมูลต้นทุน"], ["สรุปต้นทุน"]),
        task("summarize-margin-th", "สรุปกำไรขั้นต้น", "คำนวณและสรุปกำไรขั้นต้นจากตัวเลขที่ยืนยันแล้ว", ["review-costs-th"], ["ข้อมูลการขาย", "สรุปต้นทุน"], ["รายงานกำไรขั้นต้น"])
      ],
      missingInformation: [], clarificationQuestion: null
    }
  },
  {
    id: "clarification_when_period_is_missing",
    intent: intent({ intent: "recordkeeping", summary: "စီးပွားရေးစာရင်းကို စစ်ဆေးရန်။" }),
    output: {
      version: 1, status: "needs_clarification", summary: "စာရင်းစစ်ဆေးမည့် ကာလကို အရင်သတ်မှတ်ရန် လိုအပ်ပါသည်။",
      tasks: [], missingInformation: ["ကာလ"],
      clarificationQuestion: "ဘယ်ကာလအတွက် စာရင်းကို စစ်ဆေးပေးရမလဲ?"
    }
  }
];

test("generation fixtures produce exact independently declared task plans", async () => {
  for (const fixture of cases) {
    const actual = await generateTaskPlan(fixture.intent, async () => JSON.stringify(fixture.output));
    assert.deepEqual(actual, fixture.output, fixture.id);
  }
});

test("generated dependency graph preserves valid prerequisites and parallel branches", async () => {
  const plan = cases[0].output;
  const actual = await generateTaskPlan(cases[0].intent, async () => JSON.stringify(plan));
  const byId = new Map(actual.tasks.map((item) => [item.id, item]));
  assert.deepEqual(byId.get("collect-quotes").dependsOn, []);
  assert.deepEqual(byId.get("normalize-costs").dependsOn, ["collect-quotes"]);
  assert.deepEqual(byId.get("summarize-options").dependsOn, ["normalize-costs"]);

  const parallel = {
    ...plan,
    tasks: [
      task("supplier-a", "Review supplier A", "Review supplied quotation A."),
      task("supplier-b", "Review supplier B", "Review supplied quotation B."),
      task("compare", "Compare suppliers", "Compare both reviewed quotations.", ["supplier-a", "supplier-b"])
    ]
  };
  const result = await generateTaskPlan(cases[0].intent, async () => JSON.stringify(parallel));
  assert.deepEqual(result.tasks[2].dependsOn, ["supplier-a", "supplier-b"]);
});

test("rejects hallucinated dependencies, cycles, extra authority fields, and guessed clarification tasks", async () => {
  const base = cases[0].output;
  const invalidPlans = [
    { ...base, tasks: [task("prepare", "Prepare", "Prepare.", ["not-present"])] },
    { ...base, tasks: [task("a", "A", "A.", ["b"]), task("b", "B", "B.", ["a"])] },
    { ...base, execute: true },
    { ...cases.find((fixture) => fixture.id === "clarification_when_period_is_missing").output, tasks: [task("guessed", "Guessed action", "Invented before clarification.")] }
  ];
  for (const invalid of invalidPlans) {
    await assert.rejects(
      generateTaskPlan(cases[0].intent, async () => JSON.stringify(invalid)),
      TypeError
    );
  }
});

test("clarification and unsupported intents never invoke the generator", async () => {
  let calls = 0;
  const generate = async () => { calls += 1; return JSON.stringify(cases[0].output); };
  const unclear = intent({
    status: "needs_clarification", intent: "unknown",
    missingInformation: ["period"], clarificationQuestion: "Which period?"
  });
  const unsupported = intent({ status: "unsupported", intent: "unknown" });
  await assert.rejects(generateTaskPlan(unclear, generate), /requires an understood intent/);
  await assert.rejects(generateTaskPlan(unsupported, generate), /requires an understood intent/);
  assert.equal(calls, 0);
});
