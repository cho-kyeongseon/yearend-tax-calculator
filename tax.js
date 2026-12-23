/* 2026년 귀속 근로소득 연말정산 계산 로직 (화면과 분리)
 * 근거: 법제처 소득세법·조세특례제한법·시행령(2026-12-23 확인), 국세청 보도참고자료(2026-12-16)
 * 금액 단위는 모두 원. 다음 해에는 이 파일의 숫자만 고치면 된다.
 */
(function (root) {
  'use strict';
  const YEAR = 2026;
  const MAN = 10000;
  const min = Math.min, max = Math.max, fl = Math.floor;
  const pos = (v) => max(0, Number(v) || 0);
  const cut = (v) => fl(v + 1e-6);              // 원 미만 버림(소수 오차 보정)

  const t10 = (v) => Math.trunc((v + (v < 0 ? -1e-6 : 1e-6)) / 10) * 10 || 0;   // 10원 미만 버림

  /* 소득세법 제47조 근로소득공제 (최대 2천만원) */
  function earnedDeduction(s) {
    let d;
    if (s <= 500 * MAN) d = s * 0.7;
    else if (s <= 1500 * MAN) d = 350 * MAN + (s - 500 * MAN) * 0.4;
    else if (s <= 4500 * MAN) d = 750 * MAN + (s - 1500 * MAN) * 0.15;
    else if (s <= 10000 * MAN) d = 1200 * MAN + (s - 4500 * MAN) * 0.05;
    else d = 1475 * MAN + (s - 10000 * MAN) * 0.02;
    return cut(min(d, 2000 * MAN, s));
  }

  /* 소득세법 제55조 기본세율: [이 금액까지, 세율, 구간 시작, 누적세액] */
  const BRACKETS = [
    [1400, 0.06, 0, 0], [5000, 0.15, 1400, 84], [8800, 0.24, 5000, 624],
    [15000, 0.35, 8800, 1536], [30000, 0.38, 15000, 3706], [50000, 0.40, 30000, 9406],
    [100000, 0.42, 50000, 17406], [Infinity, 0.45, 100000, 38406],
  ];
  function bracket(base) { return BRACKETS.find((b) => base <= b[0] * MAN); }
  function incomeTax(base) {
    const b = bracket(base);
    return cut(b[3] * MAN + (base - b[2] * MAN) * b[1]);
  }

  /* 소득세법 제59조 근로소득세액공제 */
  function earnedCredit(tax, s) {
    const c = tax <= 130 * MAN ? tax * 0.55 : 71.5 * MAN + (tax - 130 * MAN) * 0.3;
    let lim;
    if (s <= 3300 * MAN) lim = 74 * MAN;
    else if (s <= 7000 * MAN) lim = max(66 * MAN, 74 * MAN - (s - 3300 * MAN) * 0.008);
    else if (s <= 12000 * MAN) lim = max(50 * MAN, 66 * MAN - (s - 7000 * MAN) * 0.5);
    else lim = max(20 * MAN, 50 * MAN - (s - 12000 * MAN) * 0.5);
    return cut(min(c, lim));
  }

  /* 부양가족 한 명이 어떤 공제를 받는지 판정. 소득요건(100만원 이하)은 입력하는 사람이 확인한다. */
  function checkMember(m) {
    const y = Number(m.birth);
    if (!(y >= 1900 && y <= YEAR)) return { ok: false, empty: true, reason: '출생연도를 입력하세요' };
    const age = YEAR - y;
    const dis = !!m.disabled;
    const ageOk = m.rel === 'spouse' || dis ||
      (m.rel === 'child' && age <= 20) || (m.rel === 'parent' && age >= 60) ||
      (m.rel === 'sibling' && (age <= 20 || age >= 60));
    if (!ageOk) {
      const need = { child: '20세 이하', parent: '60세 이상', sibling: '20세 이하 또는 60세 이상' }[m.rel];
      return { ok: false, age, reason: `올해 ${age}세 · 기본공제 대상 아님 (${need})` };
    }
    return {
      ok: true, age, disabled: dis, senior: age >= 70,
      isChild: m.rel === 'child',
      // 2026년분은 9세 이상, 단 2017년생은 제외 (법률 제21548호 부칙 제2조)
      childCredit: m.rel === 'child' && age >= 9 && y !== 2017,
      birthOrder: m.rel === 'child' ? Number(m.birthOrder) || 0 : 0,
    };
  }

  /* 조특법 제126조의2 신용카드 등 소득공제 */
  function cardDeduction(c, s, kids) {
    const low = s <= 7000 * MAN;
    const market = pos(c.market), transit = pos(c.transit);
    const culture = low ? pos(c.culture) : 0;
    // 7천만원을 넘으면 문화체육분은 결제수단에 따라 나뉘는데, 구분을 모르므로 낮은 쪽(신용카드 15%)으로 본다
    const credit = pos(c.credit) + (low ? 0 : pos(c.culture));
    const debit = pos(c.debit);
    const used = market + transit + culture + credit + debit;
    const floor = s * 0.25;
    const base = [300, 350, 400], high = [250, 275, 300];
    const limit = (low ? base : high)[min(2, kids)] * MAN;
    const out = { used, floor, limit, amount: 0 };
    if (used <= floor) return out;
    const gross = (market + transit) * 0.4 + (culture + debit) * 0.3 + credit * 0.15;
    let minus;
    if (floor <= credit) minus = floor * 0.15;
    else if (floor <= credit + debit + culture) minus = credit * 0.15 + (floor - credit) * 0.3;
    else minus = credit * 0.15 + (debit + culture) * 0.3 + (floor - credit - debit - culture) * 0.4;
    const calc = max(0, gross - minus);
    const extraCap = low
      ? min(300 * MAN, (market + transit) * 0.4 + culture * 0.3)
      : min(200 * MAN, (market + transit) * 0.4);
    out.extra = cut(min(max(0, calc - limit), extraCap));
    out.amount = cut(min(calc, limit)) + out.extra;
    return out;
  }

  /* 소득세법 제59조의4 ② 의료비 */
  function medicalCredit(m, s) {
    let rest = s * 0.03;                       // 총급여 3% 문턱을 일반 → 본인 등 → 미숙아 → 난임 순으로 뺀다
    const eat = (v) => { const u = min(v, rest); rest -= u; return v - u; };
    const general = min(eat(pos(m.general)), 700 * MAN);
    const special = eat(pos(m.special));
    const preemie = eat(pos(m.preemie));
    const infertility = eat(pos(m.infertility));
    return cut(general * 0.15 + special * 0.15 + preemie * 0.2 + infertility * 0.3);
  }

  const EDU_LIMIT = { self: Infinity, school: 300 * MAN, univ: 900 * MAN, special: Infinity };
  function educationCredit(rows) {
    return cut((rows || []).reduce((a, r) => a + min(pos(r.amount), EDU_LIMIT[r.type] || 0), 0) * 0.15);
  }

  /* 소득세법 제59조의4 ④ 기부금: 특례 → 일반(종교 외) → 종교, 1천만원 초과분 30% */
  function donationCredit(d, income) {
    const special = min(pos(d.special), income);
    const left = income - special;
    const gen = pos(d.general), rel = pos(d.religious);
    const lim = rel > 0 ? left * 0.1 + min(left * 0.2, gen) : left * 0.3;
    const total = special + min(gen + rel, lim);
    return { amount: cut(min(total, 1000 * MAN) * 0.15 + max(0, total - 1000 * MAN) * 0.3), over: gen + rel > lim || pos(d.special) > income };
  }
  /* 조특법 제76조 정치자금 */
  function politicalCredit(v) {
    v = pos(v);
    return cut(min(v, 10 * MAN) * 100 / 110 + max(0, min(v, 3000 * MAN) - 10 * MAN) * 0.15 + max(0, v - 3000 * MAN) * 0.25);
  }
  /* 조특법 제58조 고향사랑기부금 */
  function hometownCredit(v, disaster) {
    v = min(pos(v), 2000 * MAN);
    return cut(min(v, 10 * MAN) * 100 / 110 + max(0, min(v, 20 * MAN) - 10 * MAN) * 0.4 + max(0, v - 20 * MAN) * (disaster ? 0.3 : 0.15));
  }

  /* 조특법 제91조의28 국민성장펀드 */
  function growthFund(v) {
    v = pos(v);
    return cut(min(v, 3000 * MAN) * 0.4 + max(0, min(v, 5000 * MAN) - 3000 * MAN) * 0.2 + max(0, min(v, 7000 * MAN) - 5000 * MAN) * 0.1);
  }

  const MORTGAGE = { a: 2000, b: 1800, c: 800, d: 600 };

  /* 한 가지 방식(항목별 / 표준세액공제)으로 끝까지 계산 */
  function run(i, standard) {
    const s = pos(i.salary);
    const notes = [];
    const earned = earnedDeduction(s);
    const income = s - earned;
    const ded = [], cred = [];
    const addD = (k, v, sub) => { if (v > 0) ded.push({ k, v: cut(v), sub }); return cut(max(0, v)); };
    const addC = (k, v, g) => { if (v > 0) cred.push({ k, v: cut(v), g }); };

    /* 인적공제 */
    const self = checkMember({ rel: 'spouse', birth: i.birth || 1990, disabled: i.disabled });
    const people = [self].concat((i.members || []).map(checkMember).filter((p) => p.ok));
    const spouseTaken = (i.members || []).some((m) => m.rel === 'spouse' && checkMember(m).ok);
    const children = people.filter((p) => p.isChild);
    let personal = addD(`기본공제 ${people.length}명`, people.length * 150 * MAN);
    personal += addD('경로우대 (70세 이상)', people.filter((p) => p.senior).length * 100 * MAN);
    personal += addD('장애인', people.filter((p) => p.disabled).length * 200 * MAN);
    const single = i.married !== true && !spouseTaken;
    if (single && children.length) personal += addD('한부모', 100 * MAN);
    else if (i.womanDeduction && income <= 3000 * MAN) personal += addD('부녀자', 50 * MAN);
    else if (i.womanDeduction) notes.push('부녀자공제는 근로소득금액이 3,000만원 이하일 때만 받을 수 있어 뺐습니다.');

    const pension = addD('국민연금 등 연금보험료', pos(i.pension));
    const health = standard ? 0 : addD('건강·고용보험료', pos(i.health));

    /* 주택자금 (소득세법 제52조 ④⑤⑥, 조특법 제87조 ⑤) */
    let sub = min(pos(i.subscription), 300 * MAN) * 0.4;
    if (sub > 0 && s > 7000 * MAN) { sub = 0; notes.push('주택청약 소득공제는 총급여 7,000만원 이하만 받을 수 있어 뺐습니다.'); }
    const lease = standard ? 0 : min(pos(i.lease) * 0.4, 400 * MAN - sub);
    const mort = standard ? 0 : min(pos(i.mortgage), max(0, (MORTGAGE[i.mortgageType] || 800) * MAN - sub - lease));

    const card = cardDeduction(i.card || {}, s, children.length);
    const stock = min(pos(i.employeeStock), 400 * MAN);
    const fund = growthFund(i.growthFund);
    let capped = 0;
    capped += addD('주택청약종합저축', sub);
    capped += addD('주택임차차입금 원리금', lease);
    capped += addD('장기주택저당차입금 이자', mort);
    capped += addD('신용카드 등 사용금액', card.amount);
    capped += addD('우리사주조합 출연금', stock);
    capped += addD('국민성장펀드 투자', fund);
    const over = max(0, capped - 2500 * MAN);   // 조특법 제132조의2 종합한도
    if (over > 0) { ded.push({ k: '종합한도 2,500만원 초과분', v: -over }); notes.push('카드·주택·투자 공제의 합계가 종합한도 2,500만원을 넘어 초과분을 뺐습니다.'); }
    const youth = addD('청년형 장기집합투자증권저축', min(pos(i.youthFund), 600 * MAN) * 0.4);

    const totalDed = personal + pension + health + capped - over + youth;
    const base = max(0, income - totalDed);
    const tax = incomeTax(base);

    /* 중소기업 취업자 감면 (조특법 제30조, 시행령 제27조 ⑨) */
    const rate = { youth: 0.9, other: 0.7 }[i.sme] || 0;
    const smePay = i.smePay > 0 ? min(i.smePay, s) : s;
    const ratio = s > 0 ? smePay / s : 0;
    const relief = rate ? cut(min(tax * ratio * rate, 200 * MAN)) : 0;
    addC(`중소기업 취업자 감면 (${rate * 100}%)`, relief, 'relief');
    const ec = earnedCredit(tax, s);
    addC('근로소득', relief && tax ? ec * (1 - relief / tax) : ec, 'etc');

    const nKid = children.filter((p) => p.childCredit).length;
    addC(`자녀 ${nKid}명`, nKid === 0 ? 0 : nKid === 1 ? 25 * MAN : 55 * MAN + (nKid - 2) * 40 * MAN, 'etc');
    addC('출산·입양', children.reduce((a, p) => a + [0, 30, 50, 70][p.birthOrder] * MAN, 0), 'etc');
    if (i.newlywed) addC('결혼', 50 * MAN, 'etc');

    const savings = min(pos(i.pensionSavings), 600 * MAN);
    const pensionBase = min(savings + pos(i.irp), 900 * MAN);
    const pRate = s <= 5500 * MAN ? 0.15 : 0.12;
    addC('연금저축·퇴직연금', pensionBase * pRate, 'etc');

    if (standard) addC('표준세액공제', 13 * MAN, 'etc');
    else {
      addC('보장성보험', min(pos(i.insurance), 100 * MAN) * 0.12 + min(pos(i.insuranceDisabled), 100 * MAN) * 0.15, 'special');
      addC('의료비', medicalCredit(i.medical || {}, s), 'special');
      addC('교육비', educationCredit(i.education), 'special');
      let rent = min(pos(i.rent), max(0, 1000 * MAN - pos(i.rentSpouse)));
      if (rent > 0 && s > 8000 * MAN) { rent = 0; notes.push('월세액 세액공제는 총급여 8,000만원 이하만 받을 수 있어 뺐습니다.'); }
      addC('월세', rent * (s <= 5500 * MAN ? 0.17 : 0.15), 'special');
      const don = donationCredit(i.donation || {}, income);
      addC('기부금', don.amount, 'etc');
      if (don.over) notes.push('기부금이 올해 한도를 넘었습니다. 넘은 금액은 10년 안에 이월해서 공제받을 수 있습니다.');
    }
    addC('정치자금 기부금', politicalCredit((i.donation || {}).political), 'etc');
    addC('고향사랑 기부금', hometownCredit((i.donation || {}).hometown, (i.donation || {}).disaster), 'etc');

    const totalCred = cred.reduce((a, c) => a + c.v, 0);
    const decided = t10(max(0, tax - totalCred));   // 원천징수영수증처럼 10원 미만은 버린다
    const local = t10(decided * 0.1);
    return {
      standard, salary: s, earned, income, ded, totalDed, base, rate: bracket(base)[1], tax,
      cred, totalCred, unused: max(0, totalCred - tax), decided, local, notes, card,
      pensionBase, pensionRate: pRate, childCount: children.length,
    };
  }

  /* 두 방식을 모두 계산해서 세금이 적은 쪽을 고른다 */
  function calculate(i) {
    const a = run(i, false), b = run(i, true);
    const r = b.decided < a.decided ? b : a;
    r.other = r === a ? b.decided : a.decided;
    const paid = pos(i.paid);
    r.paid = paid;
    r.paidLocal = i.paidLocal > 0 ? pos(i.paidLocal) : t10(paid * 0.1);
    // 양수 = 돌려받음, 음수 = 더 냄
    r.diffTax = t10(paid - r.decided);
    r.diffLocal = t10(r.paidLocal - r.local);
    r.diff = r.diffTax + r.diffLocal;
    return r;
  }

  /* 4대보험 추정 (2026년 근로자 부담 요율, 매달 같은 월급이라고 가정) */
  function estimateInsurance(salary) {
    const m = pos(salary) / 12;
    const pension = fl(min(m, 637 * MAN) * 0.0475 / 10) * 10 * 12;
    const h = fl(m * 0.03595 / 10) * 10;
    const care = fl(h * 0.1314 / 10) * 10;
    const emp = fl(m * 0.009 / 10) * 10;
    return { pension, health: (h + care + emp) * 12 };
  }

  root.YearEndTax = {
    YEAR, calculate, run, checkMember, estimateInsurance, earnedDeduction, incomeTax, earnedCredit,
    cardDeduction, medicalCredit, educationCredit, donationCredit, politicalCredit, hometownCredit, growthFund,
  };
})(typeof window !== 'undefined' ? window : globalThis);
