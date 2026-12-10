// Generates stocks.json from compact specs below.
// Run:  node tools/gen_stocks.mjs
// Price histories are deterministic (seeded by ticker) so re-running is stable.
// For the LIVE study you can either edit stocks.json directly, or edit these
// specs (real tickers, frozen figures) and regenerate.

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const AS_OF = "2025-06-30";
const MONTHS = ["2024-07","2024-08","2024-09","2024-10","2024-11","2024-12",
                "2025-01","2025-02","2025-03","2025-04","2025-05","2025-06"];

function seedFrom(str){ let h=2166136261; for(const c of str){ h^=c.charCodeAt(0); h=Math.imul(h,16777619);} return (h>>>0); }
function rng(seed){ let s=seed||123456789; return ()=>{ s^=s<<13; s^=s>>>17; s^=s<<5; return ((s>>>0)/4294967296); }; }

function history(ticker, price, drift, vol){
  const r = rng(seedFrom(ticker));
  const start = price / (1 + drift);
  const n = MONTHS.length;
  const pts = [];
  for(let i=0;i<n;i++){
    const base = start + (price - start) * (i/(n-1));
    const noise = (r()*2 - 1) * vol * base;
    let v = base + noise;
    pts.push(v);
  }
  pts[n-1] = price; // anchor last point exactly at current price
  return pts.map((v,i)=>({ date: MONTHS[i], close: +v.toFixed(2) }));
}
function range52(hist){
  const vals = hist.map(h=>h.close);
  return "$"+Math.min(...vals).toFixed(2)+" – $"+Math.max(...vals).toFixed(2);
}

function build(spec){
  const hist = history(spec.ticker, spec.price, spec.drift, spec.vol);
  const m = {};
  m["Market cap"] = spec.mktCap;
  m["P/E (trailing)"] = spec.peT;
  m["Forward P/E"] = spec.fwdPe;
  if (spec.ps) m["Price / sales"] = spec.ps;
  m["Revenue (TTM)"] = spec.revTTM;
  m["Revenue growth (YoY)"] = spec.revGrowth;
  m["Gross margin"] = spec.grossM;
  m["Operating margin"] = spec.opM;
  m["Net margin"] = spec.netM;
  m["Debt / equity"] = spec.de;
  m["Free cash flow (TTM)"] = spec.fcf;
  m["Dividend yield"] = spec.divYield;
  m["52-week range"] = range52(hist);
  m["Beta"] = spec.beta;
  m["Consensus rating"] = spec.rating;
  return {
    ticker: spec.ticker, name: spec.name, sector: spec.sector,
    currency: "USD", price: spec.price, asOf: AS_OF,
    description: spec.description, metrics: m, priceHistory: hist,
    headlines: spec.headlines
  };
}

// ---------------- EASY POOL (single stocks) ----------------
const EASY = [
  {
    ticker:"NWL", name:"Northwind Logistics", sector:"Industrials · Freight & Logistics",
    price:42.15, drift:0.16, vol:0.06,
    mktCap:"$5.9B", peT:"18.4", fwdPe:"15.1", revTTM:"$4.3B", revGrowth:"+6.2%",
    grossM:"31%", opM:"12.4%", netM:"7.8%", de:"0.71", fcf:"$310M", divYield:"1.4%",
    beta:"1.25", rating:"Hold (mean target $45)",
    description:"Northwind operates a regional less-than-truckload freight network across the U.S. Midwest and a growing parcel arm. Revenue is cyclical and tied to industrial shipping volumes; management has invested heavily in terminal automation.",
    headlines:[
      "Q1 volumes rose 4% but management flagged softening industrial demand into H2.",
      "New automated Ohio terminal came online early, expected to lift operating margin ~80bps.",
      "A larger national competitor announced aggressive pricing in the Midwest parcel market."
    ]
  },
  {
    ticker:"BRT", name:"BrightPath Retail", sector:"Consumer Discretionary · Specialty Retail",
    price:19.80, drift:-0.12, vol:0.09,
    mktCap:"$2.1B", peT:"22.0", fwdPe:"13.5", revTTM:"$3.1B", revGrowth:"-1.5%",
    grossM:"42%", opM:"5.1%", netM:"2.9%", de:"0.95", fcf:"$95M", divYield:"0%",
    beta:"1.5", rating:"Hold (mean target $21)",
    description:"BrightPath runs a chain of mid-market apparel stores and a fast-growing e-commerce channel. Comparable-store sales have been soft, but a new management team is closing weak stores and pushing online, aiming for a margin turnaround.",
    headlines:[
      "Company closed 40 underperforming stores; online now 35% of sales.",
      "Gross margin improved 120bps on fewer markdowns, but traffic remains weak.",
      "Activist investor disclosed a 6% stake and is pushing for a faster turnaround."
    ]
  },
  {
    ticker:"MDX", name:"Meridian Diagnostics", sector:"Health Care · Medical Devices",
    price:112.40, drift:0.22, vol:0.05,
    mktCap:"$9.4B", peT:"31.5", fwdPe:"26.0", revTTM:"$2.2B", revGrowth:"+14%",
    grossM:"64%", opM:"22%", netM:"17%", de:"0.30", fcf:"$420M", divYield:"0.6%",
    beta:"0.9", rating:"Buy (mean target $128)",
    description:"Meridian makes point-of-care diagnostic instruments and the recurring test cartridges that run on them. Strong razor-and-blade model with high margins and steady mid-teens growth; valuation is rich.",
    headlines:[
      "Installed base of instruments grew 18%, driving high-margin cartridge revenue.",
      "FDA cleared a new cardiac test panel expected to expand the addressable market.",
      "Shares trade at a premium to med-device peers; some analysts see limited upside."
    ]
  },
  {
    ticker:"AQF", name:"AquaFlow Utilities", sector:"Utilities · Water",
    price:57.30, drift:0.05, vol:0.03,
    mktCap:"$7.8B", peT:"20.5", fwdPe:"19.2", revTTM:"$1.9B", revGrowth:"+3.1%",
    grossM:"55%", opM:"33%", netM:"19%", de:"1.30", fcf:"$210M", divYield:"3.1%",
    beta:"0.45", rating:"Hold (mean target $58)",
    description:"AquaFlow is a regulated water utility serving three states. Earnings are stable and rate-regulated, with a long dividend record. Growth depends on approved rate cases and infrastructure investment; sensitive to interest rates.",
    headlines:[
      "Regulator approved a rate increase supporting mid-single-digit earnings growth.",
      "Raised dividend for the 21st straight year.",
      "Higher interest rates raise financing costs for its large capital program."
    ]
  },
  {
    ticker:"ORB", name:"Orbital Networks", sector:"Communication Services · Satellite",
    price:31.60, drift:0.28, vol:0.13,
    mktCap:"$4.6B", peT:"n/a (unprofitable)", fwdPe:"40.0", revTTM:"$820M", revGrowth:"+33%",
    grossM:"48%", opM:"-8%", netM:"-11%", de:"0.65", fcf:"-$60M", divYield:"0%",
    beta:"1.75", rating:"Buy (mean target $37)",
    description:"Orbital operates a low-earth-orbit satellite broadband network. Subscribers are growing quickly and the network build-out is largely complete, but the company is not yet profitable and carries meaningful debt from launch costs.",
    headlines:[
      "Subscriber additions accelerated; management sees breakeven cash flow within two years.",
      "A well-funded competitor announced a rival constellation.",
      "Launch delays pushed some capacity online later than planned."
    ]
  },
  {
    ticker:"KPL", name:"Keystone Pipeline Partners", sector:"Energy · Midstream",
    price:44.90, drift:0.07, vol:0.04,
    mktCap:"$13.2B", peT:"12.5", fwdPe:"11.8", revTTM:"$6.1B", revGrowth:"+2.2%",
    grossM:"n/a", opM:"34%", netM:"20%", de:"1.20", fcf:"$1.5B", divYield:"6.8%",
    beta:"0.8", rating:"Buy (mean target $48)",
    description:"Keystone owns fee-based oil and gas pipelines with long-term contracts. Cash flows are stable and largely insulated from commodity prices, funding a high distribution, though the business carries significant debt and faces long-term energy-transition questions.",
    headlines:[
      "Reaffirmed distribution; 90% of revenue under long-term take-or-pay contracts.",
      "Announced a bolt-on acquisition of a regional gathering system.",
      "Environmental permitting delayed one expansion project."
    ]
  }
];

// ---------------- HARD POOL (three-company sets) ----------------
const HARD = [
  { id:"hard-set-1", companies:[
    { ticker:"HLR", name:"Helios Renewables", sector:"Clean Energy · Solar", price:88.40, drift:0.45, vol:0.14,
      mktCap:"$14.2B", peT:"n/a (unprofitable)", fwdPe:"54.0", ps:"6.8", revTTM:"$2.1B", revGrowth:"+38%",
      grossM:"34%", opM:"-4.2%", netM:"-6.1%", de:"0.44", fcf:"-$120M", divYield:"0%", beta:"1.9",
      rating:"Buy (mean target $102)",
      description:"Manufactures utility-scale solar inverters and is expanding into grid-storage software. High growth, not yet profitable, heavily dependent on subsidy policy.",
      headlines:["Revenue beat on strong utility orders; reiterated profitability path by 2027.","Pending legislation could cut clean-energy tax credits, a key demand driver."] },
    { ticker:"CRF", name:"Cornerstone Foods", sector:"Consumer Staples · Packaged Foods", price:63.20, drift:0.05, vol:0.03,
      mktCap:"$28.5B", peT:"16.2", fwdPe:"15.0", ps:"2.1", revTTM:"$13.6B", revGrowth:"+1.8%",
      grossM:"38%", opM:"18.5%", netM:"11.9%", de:"1.05", fcf:"$1.9B", divYield:"3.4%", beta:"0.55",
      rating:"Hold (mean target $65)",
      description:"Mature packaged-foods maker with well-known shelf-stable brands. Slow steady growth, strong cash generation, long dividend history; facing private-label pressure.",
      headlines:["Raised dividend for the 14th consecutive year; volumes flat.","Input-cost inflation easing, supporting margin stability."] },
    { ticker:"VTX", name:"Vertex Semiconductor", sector:"Technology · Semiconductors", price:154.70, drift:-0.10, vol:0.08,
      mktCap:"$41.0B", peT:"24.6", fwdPe:"19.8", ps:"7.2", revTTM:"$5.7B", revGrowth:"-3.5%",
      grossM:"62%", opM:"31%", netM:"26%", de:"0.32", fcf:"$1.4B", divYield:"1.1%", beta:"1.4",
      rating:"Buy (mean target $178)",
      description:"Designs analog and power-management chips for autos and industry. Cyclical demand near a trough, solid profitability, moderate valuation.",
      headlines:["Management says auto-chip inventories are normalizing, hinting at a 2026 recovery.","Guided next quarter below consensus on continued industrial weakness."] }
  ]},
  { id:"hard-set-2", companies:[
    { ticker:"PGX", name:"Paragon Payments", sector:"Financials · Fintech / Payments", price:76.10, drift:0.30, vol:0.11,
      mktCap:"$18.0B", peT:"48.0", fwdPe:"33.0", ps:"9.0", revTTM:"$2.0B", revGrowth:"+29%",
      grossM:"60%", opM:"14%", netM:"10%", de:"0.20", fcf:"$260M", divYield:"0%", beta:"1.6",
      rating:"Buy (mean target $88)",
      description:"Payment-processing platform for online merchants, growing fast and recently profitable. Premium valuation; competition from larger incumbents is intensifying.",
      headlines:["Payment volume up 31% YoY; take-rate held steady.","A large incumbent cut pricing on small-merchant processing."] },
    { ticker:"OMB", name:"Old Mill Bancorp", sector:"Financials · Regional Bank", price:34.90, drift:-0.05, vol:0.07,
      mktCap:"$3.2B", peT:"9.5", fwdPe:"8.8", ps:"2.6", revTTM:"$1.2B", revGrowth:"+2.0%",
      grossM:"n/a", opM:"38%", netM:"27%", de:"0.85", fcf:"$300M", divYield:"4.2%", beta:"1.1",
      rating:"Hold (mean target $36)",
      description:"Regional commercial bank with a stable deposit base. Cheap on earnings and book value, high dividend, but sensitive to interest rates and commercial real-estate exposure.",
      headlines:["Net interest margin steady; CRE loan book under investor scrutiny.","Trades below tangible book value; management announced a buyback."] },
    { ticker:"CLD", name:"Cloudspan Software", sector:"Technology · SaaS", price:41.30, drift:0.20, vol:0.15,
      mktCap:"$6.5B", peT:"n/a (unprofitable)", fwdPe:"n/a", ps:"11.0", revTTM:"$590M", revGrowth:"+42%",
      grossM:"78%", opM:"-12%", netM:"-15%", de:"0.10", fcf:"-$30M", divYield:"0%", beta:"1.8",
      rating:"Buy (mean target $48)",
      description:"Fast-growing developer-tools SaaS company. Very high gross margin and net revenue retention, but still burning cash and expensively valued on sales.",
      headlines:["ARR grew 44%; net revenue retention 122%.","Still unprofitable; guided to breakeven free cash flow next year."] }
  ]},
  { id:"hard-set-3", companies:[
    { ticker:"VLR", name:"Velar Athletics", sector:"Consumer Discretionary · Apparel", price:58.70, drift:0.25, vol:0.10,
      mktCap:"$9.0B", peT:"34.0", fwdPe:"26.5", ps:"3.4", revTTM:"$2.6B", revGrowth:"+19%",
      grossM:"52%", opM:"13%", netM:"9%", de:"0.25", fcf:"$180M", divYield:"0%", beta:"1.3",
      rating:"Buy (mean target $66)",
      description:"Premium athletic-apparel brand gaining share with younger consumers. Strong growth and brand momentum, but fashion risk and a full valuation.",
      headlines:["Direct-to-consumer sales up 27%; brand heat remains strong.","Inventory rose faster than sales, a possible markdown risk."] },
    { ticker:"HRT", name:"Hearthstone Brands", sector:"Consumer Staples · Household Goods", price:48.10, drift:0.03, vol:0.03,
      mktCap:"$16.0B", peT:"18.0", fwdPe:"16.8", ps:"2.3", revTTM:"$7.0B", revGrowth:"+2.5%",
      grossM:"45%", opM:"20%", netM:"13%", de:"0.90", fcf:"$1.1B", divYield:"2.8%", beta:"0.6",
      rating:"Hold (mean target $49)",
      description:"Maker of household and personal-care staples with steady demand and reliable cash flow. Modest growth, dependable dividend, defensive profile.",
      headlines:["Volumes stable; pricing offset input costs.","Launched a premium product line to lift mix."] },
    { ticker:"TDW", name:"Tidewater Spirits", sector:"Consumer Staples · Beverages", price:71.40, drift:0.08, vol:0.05,
      mktCap:"$12.5B", peT:"21.5", fwdPe:"19.0", ps:"4.0", revTTM:"$3.1B", revGrowth:"+6.0%",
      grossM:"58%", opM:"24%", netM:"16%", de:"0.70", fcf:"$560M", divYield:"1.9%", beta:"0.8",
      rating:"Buy (mean target $79)",
      description:"Premium spirits company with a portfolio of aged brands and pricing power. Moderate growth, good margins, some exposure to shifting consumer tastes.",
      headlines:["Premiumization lifted revenue per case; volumes flat.","Younger consumers drinking less alcohol, a long-term demand question."] }
  ]}
  ,
  { id:"hard-set-4", companies:[
    { ticker:"GST", name:"Granite State Materials", sector:"Industrials · Building Materials", price:96.20, drift:0.12, vol:0.07,
      mktCap:"$11.0B", peT:"15.0", fwdPe:"12.9", ps:"2.0", revTTM:"$5.5B", revGrowth:"+5.0%",
      grossM:"28%", opM:"16%", netM:"11%", de:"0.60", fcf:"$700M", divYield:"1.6%", beta:"1.2",
      rating:"Buy (mean target $108)",
      description:"Producer of aggregates and cement tied to infrastructure and construction spending. Cyclical but benefiting from public infrastructure programs; reasonable valuation.",
      headlines:["Backlog rose on public infrastructure awards.","Higher energy costs pressured cement margins."] },
    { ticker:"PLX", name:"Polaris Exploration", sector:"Energy · Oil & Gas E&P", price:52.80, drift:-0.15, vol:0.16,
      mktCap:"$8.3B", peT:"7.0", fwdPe:"8.5", ps:"1.8", revTTM:"$4.6B", revGrowth:"-8%",
      grossM:"n/a", opM:"30%", netM:"22%", de:"0.50", fcf:"$900M", divYield:"5.5%", beta:"1.7",
      rating:"Hold (mean target $55)",
      description:"Independent oil & gas producer. Very cheap with a high dividend, but earnings and the share price swing sharply with commodity prices.",
      headlines:["Announced a variable dividend tied to cash flow.","Earnings fell with lower realized oil prices this quarter."] },
    { ticker:"AURA", name:"Aura Robotics", sector:"Technology · Industrial Automation", price:129.90, drift:0.35, vol:0.17,
      mktCap:"$15.5B", peT:"70.0", fwdPe:"44.0", ps:"12.0", revTTM:"$1.3B", revGrowth:"+40%",
      grossM:"55%", opM:"6%", netM:"4%", de:"0.15", fcf:"$20M", divYield:"0%", beta:"2.0",
      rating:"Buy (mean target $150)",
      description:"Builds warehouse and factory automation robots. Very high growth and a large opportunity, but expensively valued and only marginally profitable.",
      headlines:["Orders doubled as retailers automate warehouses.","High valuation leaves little room for execution missteps."] }
  ]},
  { id:"hard-set-5", companies:[
    { ticker:"GENE", name:"Genomica Bio", sector:"Health Care · Biotechnology", price:64.30, drift:0.10, vol:0.20,
      mktCap:"$7.1B", peT:"n/a (unprofitable)", fwdPe:"n/a", ps:"18.0", revTTM:"$390M", revGrowth:"+55%",
      grossM:"88%", opM:"-30%", netM:"-34%", de:"0.05", fcf:"-$180M", divYield:"0%", beta:"2.1",
      rating:"Buy (mean target $80)",
      description:"Clinical-stage biotech with one approved gene therapy and a deep pipeline. Enormous upside if trials succeed, but binary regulatory risk and heavy cash burn.",
      headlines:["Pivotal trial readout expected within six months.","Cash runway covers about two years at current burn."] },
    { ticker:"CARE", name:"CareBridge Health", sector:"Health Care · Managed Care", price:118.50, drift:0.09, vol:0.05,
      mktCap:"$32.0B", peT:"14.5", fwdPe:"12.9", ps:"0.5", revTTM:"$62B", revGrowth:"+7%",
      grossM:"n/a", opM:"6%", netM:"3.5%", de:"0.55", fcf:"$2.8B", divYield:"1.5%", beta:"0.7",
      rating:"Buy (mean target $135)",
      description:"Large health insurer with steady enrollment and strong cash flow. Low margins by nature but highly predictable; exposed to regulation and medical-cost trends.",
      headlines:["Membership grew on Medicare Advantage gains.","Medical-cost ratio ticked up slightly, a watch item."] },
    { ticker:"MEDP", name:"MedPlus Devices", sector:"Health Care · Medical Devices", price:82.70, drift:0.15, vol:0.06,
      mktCap:"$11.8B", peT:"27.0", fwdPe:"22.5", ps:"5.5", revTTM:"$2.1B", revGrowth:"+11%",
      grossM:"66%", opM:"24%", netM:"18%", de:"0.35", fcf:"$380M", divYield:"0.8%", beta:"0.95",
      rating:"Buy (mean target $92)",
      description:"Maker of surgical devices with a steady mid-teens grower profile, solid margins, and a reasonable valuation relative to peers.",
      headlines:["New minimally-invasive product line gaining adoption.","Modest FX headwind to international sales."] }
  ]},
  { id:"hard-set-6", companies:[
    { ticker:"SKY", name:"Skyline Air", sector:"Industrials · Airlines", price:23.40, drift:-0.10, vol:0.15,
      mktCap:"$3.6B", peT:"6.5", fwdPe:"7.2", ps:"0.3", revTTM:"$12B", revGrowth:"+4%",
      grossM:"n/a", opM:"7%", netM:"3%", de:"1.80", fcf:"$250M", divYield:"0%", beta:"1.6",
      rating:"Hold (mean target $25)",
      description:"Low-cost airline. Very cheap on earnings but highly cyclical, fuel-price sensitive, and heavily indebted. Profits swing sharply with the travel cycle.",
      headlines:["Bookings strong into summer; fuel costs a swing factor.","High debt load limits flexibility in a downturn."] },
    { ticker:"RAIL", name:"Ironline Rail", sector:"Industrials · Railroads", price:141.20, drift:0.11, vol:0.05,
      mktCap:"$44.0B", peT:"20.0", fwdPe:"18.0", ps:"6.5", revTTM:"$6.8B", revGrowth:"+3%",
      grossM:"n/a", opM:"40%", netM:"28%", de:"0.75", fcf:"$2.0B", divYield:"2.2%", beta:"0.9",
      rating:"Buy (mean target $158)",
      description:"Freight railroad with a wide competitive moat, high margins, and consistent pricing power. Steady grower with a reliable dividend; a classic quality compounder.",
      headlines:["Pricing gains offset soft volumes; margins expanded.","Announced efficiency program targeting a lower operating ratio."] },
    { ticker:"EVX", name:"Voltway EV", sector:"Consumer Discretionary · Automakers", price:57.80, drift:0.20, vol:0.22,
      mktCap:"$19.0B", peT:"n/a (unprofitable)", fwdPe:"n/a", ps:"3.2", revTTM:"$5.9B", revGrowth:"+48%",
      grossM:"14%", opM:"-9%", netM:"-12%", de:"0.30", fcf:"-$400M", divYield:"0%", beta:"2.3",
      rating:"Hold (mean target $60)",
      description:"Pure-play electric-vehicle maker growing rapidly but burning cash with thin margins amid an EV price war. High risk, high potential reward.",
      headlines:["Deliveries up 50% but average selling prices fell on discounting.","New lower-cost model due next year, key to reaching profitability."] }
  ]}
];

// ---------------- EXAMPLE stimuli (shown as a format preview; NOT scored) ----------------
const EXAMPLE_EASY = {
  ticker:"XMP", name:"Example Manufacturing Co.", sector:"Example · Illustration only",
  price:50.00, drift:0.10, vol:0.05,
  mktCap:"$8.0B", peT:"17.0", fwdPe:"15.0", revTTM:"$4.0B", revGrowth:"+5%",
  grossM:"35%", opM:"14%", netM:"9%", de:"0.60", fcf:"$300M", divYield:"1.5%",
  beta:"1.1", rating:"Hold (mean target $52)",
  description:"This is an EXAMPLE company shown only to illustrate what a single-stock (Task A) task looks like. In the real study the company will be different. You would read the data below and decide BUY or SELL.",
  headlines:["Example headline: results were roughly in line with expectations.","Example headline: management gave a cautious outlook for the year."]
};
const EXAMPLE_HARD = [
  { ticker:"XA", name:"Example Alpha Inc.", sector:"Example · Illustration only", price:40.00, drift:0.30, vol:0.12,
    mktCap:"$6B", peT:"n/a", fwdPe:"45", ps:"7.0", revTTM:"$900M", revGrowth:"+35%", grossM:"40%", opM:"-3%", netM:"-5%",
    de:"0.30", fcf:"-$50M", divYield:"0%", beta:"1.8", rating:"Buy (example)",
    description:"EXAMPLE fast-growing, not-yet-profitable company (for illustration only).",
    headlines:["Example headline: revenue grew quickly.","Example headline: still burning cash."] },
  { ticker:"XB", name:"Example Beta Corp.", sector:"Example · Illustration only", price:60.00, drift:0.04, vol:0.03,
    mktCap:"$20B", peT:"16", fwdPe:"15", ps:"2.0", revTTM:"$10B", revGrowth:"+2%", grossM:"38%", opM:"18%", netM:"12%",
    de:"1.0", fcf:"$1.5B", divYield:"3.2%", beta:"0.6", rating:"Hold (example)",
    description:"EXAMPLE mature, stable, dividend-paying company (for illustration only).",
    headlines:["Example headline: steady results, raised the dividend.","Example headline: slow growth."] },
  { ticker:"XC", name:"Example Gamma Ltd.", sector:"Example · Illustration only", price:120.00, drift:-0.08, vol:0.08,
    mktCap:"$30B", peT:"24", fwdPe:"20", ps:"6.0", revTTM:"$5B", revGrowth:"-3%", grossM:"60%", opM:"30%", netM:"25%",
    de:"0.35", fcf:"$1.2B", divYield:"1.0%", beta:"1.3", rating:"Buy (example)",
    description:"EXAMPLE cyclical, profitable company near a downturn (for illustration only).",
    headlines:["Example headline: profitable but sales dipped this quarter.","Example headline: signs of a possible recovery ahead."] }
];

const easyOut = EASY.map(build).map((c,i)=>({ id:"easy-"+c.ticker.toLowerCase(), asOf:AS_OF, ...c }));
const hardOut = HARD.map(set=>({ id:set.id, asOf:AS_OF, currency:"USD", companies:set.companies.map(build) }));
const exampleOut = {
  easy: { id:"example-easy", asOf:AS_OF, ...build(EXAMPLE_EASY) },
  hard: { id:"example-hard", asOf:AS_OF, currency:"USD", companies:EXAMPLE_HARD.map(build) }
};

const out = {
  _README: "SWAPPABLE STIMULI generated by tools/gen_stocks.mjs. Fictional but realistic companies for piloting. For the LIVE study, replace with REAL tickers frozen at 'asOf' so recommendations can be scored against ACTUAL subsequent returns. 'easy' = pool of single stocks; 'hard' = pool of three-company sets. 'example' = illustration-only stimuli shown in the pre-study preview (NOT scored). Each participant's tasks draw distinct scored stimuli in order (no repeats within a session).",
  easy: easyOut,
  hard: hardOut,
  example: exampleOut
};

fs.writeFileSync(path.join(__dirname, "..", "stocks.json"), JSON.stringify(out, null, 2));
console.log("Wrote stocks.json:", easyOut.length, "easy,", hardOut.length, "hard sets, + example preview");
