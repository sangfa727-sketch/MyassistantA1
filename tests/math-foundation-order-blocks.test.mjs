import test from "node:test";
import assert from "node:assert/strict";
import { calculateOrderBlocks, MATH_FOUNDATION_VERSION } from "../lib/math-foundation/index.mjs";
const bullish = [
 {open:"9",high:"10",low:"8",close:"9"},{open:"10",high:"12",low:"9",close:"11"},
 {open:"10",high:"11",low:"9",close:"9.5"},{open:"10",high:"10.5",low:"9",close:"9.5"},
 {open:"11",high:"13",low:"10",close:"12.5"},{open:"10.5",high:"11",low:"9.75",close:"10.5"},
 {open:"9",high:"10",low:"8.5",close:"8.5"}
];
const bearish = [
 {open:"9",high:"10",low:"8",close:"9"},{open:"9",high:"11",low:"7",close:"8"},
 {open:"8",high:"10",low:"8",close:"9"},{open:"9",high:"11",low:"9",close:"10"},
 {open:"7",high:"12",low:"6",close:"6.5"},{open:"8",high:"10",low:"7",close:"9"},
 {open:"11",high:"12",low:"10",close:"11.5"}
];
test("bullish order block derives from last bearish candle and tracks invalidation",()=>{
 const r=calculateOrderBlocks({candles:bullish,swingLeftBars:1,swingRightBars:1});
 assert.equal(MATH_FOUNDATION_VERSION,"1.35.0"); assert.equal(r.version,"1.31.0");
 assert.deepEqual(r.orderBlocks.map(b=>[b.index,b.direction,b.structureEventIndex,b.lower,b.upper]),[[3,"bullish",4,"9","10.5"]]);
 assert.equal(r.orderBlocks[0].status,"invalidated"); assert.equal(r.orderBlocks[0].firstMitigationAt,5);
 assert.equal(r.orderBlocks[0].maxFillPercent,"100"); assert.equal(r.summary.invalidatedCount,1);
});
test("bearish order block derives from last bullish candle and tracks invalidation",()=>{
 const r=calculateOrderBlocks({candles:bearish,swingLeftBars:1,swingRightBars:1});
 assert.deepEqual(r.orderBlocks.map(b=>[b.index,b.direction,b.structureEventIndex,b.lower,b.upper]),[[3,"bearish",4,"9","11"]]);
 assert.equal(r.orderBlocks[0].status,"invalidated"); assert.equal(r.orderBlocks[0].firstMitigationAt,5);
});
test("partial mitigation is monotonic and keeps tracking after first fill",()=>{
 const data=[...bullish.slice(0,5),{open:"11",high:"12",low:"9.75",close:"11"},{open:"11",high:"12",low:"10",close:"11"}];
 const r=calculateOrderBlocks({candles:data,swingLeftBars:1,swingRightBars:1});
 assert.equal(r.orderBlocks[0].status,"partially-mitigated"); assert.equal(r.orderBlocks[0].maxFillPercent,"50");
 assert.deepEqual(r.events.filter(e=>e.type==="order-block-mitigation").map(e=>[e.index,e.fillPercent]),[[5,"50"]]);
});
test("wick-only distal breach does not invalidate without a close beyond zone",()=>{
 const data=[...bullish.slice(0,5),{open:"9",high:"10.5",low:"8",close:"9.5"}];
 const r=calculateOrderBlocks({candles:data,swingLeftBars:1,swingRightBars:1});
 assert.equal(r.orderBlocks[0].status,"mitigated"); assert.equal(r.orderBlocks[0].maxFillPercent,"100");
 assert.equal(r.series[5].invalidations.length,0);
});
test("formation and BOS candles cannot mitigate their own block",()=>{
 const r=calculateOrderBlocks({candles:bullish.slice(0,5),swingLeftBars:1,swingRightBars:1});
 assert.equal(r.orderBlocks[0].status,"active"); assert.equal(r.orderBlocks[0].firstMitigationAt,null);
 assert.equal(r.series[3].mitigations.length,0); assert.equal(r.series[4].mitigations.length,0);
});
test("output is deterministic, immutable and does not mutate input",()=>{
 const input=structuredClone(bullish), before=JSON.stringify(bullish);
 const r=calculateOrderBlocks({candles:input,swingLeftBars:1,swingRightBars:1,precision:4});
 assert.deepEqual(calculateOrderBlocks({candles:input,swingLeftBars:1,swingRightBars:1,precision:4}),r);
 assert.equal(JSON.stringify(input),before); assert.equal(Object.isFrozen(r),true);
 assert.equal(Object.isFrozen(r.orderBlocks),true); assert.equal(Object.isFrozen(r.orderBlocks[0]),true);
 assert.equal(Object.isFrozen(r.series[0].newOrderBlocks),true);
});
test("rejects malformed inputs and delegates OHLC validation",()=>{
 assert.throws(()=>calculateOrderBlocks(null),{code:"INVALID_ORDER_BLOCK_INPUT"});
 assert.throws(()=>calculateOrderBlocks({candles:bullish,unknown:true}),{code:"UNEXPECTED_ORDER_BLOCK_FIELD"});
 assert.throws(()=>calculateOrderBlocks({candles:bullish,precision:13}),{code:"INVALID_PRECISION"});
 assert.throws(()=>calculateOrderBlocks({candles:bullish.slice(0,2),swingLeftBars:1,swingRightBars:1}),{code:"INVALID_MARKET_STRUCTURE_SERIES"});
 assert.throws(()=>calculateOrderBlocks({candles:[{...bullish[0],low:"11"},...bullish.slice(1)],swingLeftBars:1,swingRightBars:1}),{code:"INVALID_MARKET_STRUCTURE_OHLC"});
});
