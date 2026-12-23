/* 근로소득원천징수영수증·홈택스 간소화 PDF에서 금액을 찾아낸다.
 * PDF는 브라우저 안에서만 읽고 어디에도 보내지 않는다. 주민등록번호는 생년월일만 꺼내 쓴다.
 * 결과: { items:[{group, who, label, field, amount, on, note}], self, people, year, warnings, skipped }
 */
(function (root) {
  'use strict';
  const CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/';
  const YEAR = root.YearEndTax.YEAR;
  const MONEY = /^-?(\d{1,3}(,\d{3})+|0)$/;
  const money = (t) => Number(t.replace(/,/g, ''));
  const squash = (s) => s.replace(/[\s·ㆍ・|]/g, '');

  /* ---------- 1. PDF → 글자 조각 ---------- */
  let lib;
  function loadLib() {
    return lib || (lib = new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = CDN + 'build/pdf.min.js'; s.crossOrigin = 'anonymous';
      s.onload = () => { root.pdfjsLib.GlobalWorkerOptions.workerSrc = CDN + 'build/pdf.worker.min.js'; ok(root.pdfjsLib); };
      s.onerror = () => { lib = null; s.remove(); no(new Error('PDF 읽기 도구를 불러오지 못했습니다. 인터넷 연결을 확인하세요.')); };
      document.head.append(s);
    }));
  }

  async function readPages(file, askPassword) {
    const pdfjs = await loadLib();
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, cMapUrl: CDN + 'cmaps/', cMapPacked: true });
    task.onPassword = (submit, reason) => {
      const pw = askPassword(file.name, reason === 2);
      if (pw) submit(pw); else task.destroy();
    };
    const doc = await task.promise;
    const pages = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const raw = [];
      for (const it of (await page.getTextContent()).items) {
        if (!it.str || !it.str.trim()) continue;
        const m = pdfjs.Util.transform(vp.transform, it.transform);
        if (Math.abs(m[1]) > 0.5) continue;                 // 기울어진 글자(배경 무늬)는 버린다
        // 한 조각에 여러 낱말이 있으면 글자 수 비율로 위치를 나눈다
        const re = /\S+/g; let w;
        while ((w = re.exec(it.str))) {
          const u = it.width / it.str.length;
          raw.push({ t: w[0], x0: m[4] + u * w.index, x1: m[4] + u * (w.index + w[0].length), y: m[5] });
        }
      }
      pages.push({ no: n, w: vp.width, h: vp.height, lines: toLines(raw) });
    }
    await task.destroy();
    return pages;
  }

  function toLines(raw) {
    raw.sort((a, b) => a.y - b.y || a.x0 - b.x0);
    const lines = [];
    for (const r of raw) {
      const l = lines[lines.length - 1];
      if (l && Math.abs(l.y - r.y) <= 2.5) l.tokens.push(r); else lines.push({ y: r.y, tokens: [r] });
    }
    for (const l of lines) {
      l.tokens.sort((a, b) => a.x0 - b.x0);
      // 글자마다 쪼개진 숫자(35, + 400)는 붙인다
      l.tokens = l.tokens.reduce((out, t) => {
        const p = out[out.length - 1];
        if (p && t.x0 - p.x1 < 0.8 && /^[-\d,]+$/.test(p.t + t.t) && !MONEY.test(p.t)) { p.t += t.t; p.x1 = t.x1; } else out.push({ ...t });
        return out;
      }, []);
      l.text = squash(l.tokens.map((t) => t.t).join(''));
      l.nums = l.tokens.filter((t) => MONEY.test(t.t));
    }
    return lines;
  }

  /* ---------- 2. 공통 도우미 ---------- */
  function birthOf(front, seventh) {
    const yy = Number(front.slice(0, 2));
    const y = /[1256]/.test(seventh) ? 1900 + yy : /[3478]/.test(seventh) ? 2000 + yy : (yy > YEAR % 100 ? 1900 : 2000) + yy;
    return { year: y, md: front.slice(2) };
  }
  function person(page) {
    for (const l of page.lines) {
      const m = l.text.match(/^(?:⑥?성명)?([^⑦\d(]+).*?(\d{6})-([\d*])[\d*]{6}/);
      const name = m && m[1].replace(/주민등록번호.*/, '');
      if (name) return { name, ...birthOf(m[2], m[3]) };
    }
    return null;
  }
  /* 한 글자씩 떨어져 있는 이름표를 낱말로 붙인다. 금액은 따로 둔다 */
  function phrases(page) {
    const out = [];
    for (const l of page.lines) {
      let p = null;
      for (const t of l.tokens) {
        if (MONEY.test(t.t)) { out.push({ ...t, y: l.y }); p = null; }
        else if (p && t.x0 - p.x1 < 3) { p.t += t.t; p.x1 = t.x1; }
        else { p = { ...t, y: l.y }; out.push(p); }
      }
    }
    return out;
  }
  /* label 이 들어 있는 줄에서 그 뒤에 나오는 마지막 금액 */
  function lastMoney(page, re) {
    let v = null;
    for (const l of page.lines) if (re.test(l.text) && l.nums.length) v = money(l.nums[l.nums.length - 1].t);
    return v;
  }

  /* ---------- 3. 근로소득원천징수영수증 (별지 제24호서식(1)) ---------- */
  function receiptFirst(page) {
    const all = phrases(page);
    const find = (re, minY) => all.find((t) => re.test(t.t) && t.y > (minY || 0));
    const near = (y, d) => all.filter((t) => MONEY.test(t.t) && Math.abs(t.y - y) <= (d || 6)).sort((a, b) => a.x0 - b.x0);
    const r = { salary: 0 };
    const sum = page.lines.find((l) => /^(16|⑯)?계[\d,]*/.test(l.text) && l.nums.length);
    if (sum) {
      const v = sum.nums.map((t) => money(t.t));
      r.salary = v[v.length - 1];
      r.hasPrev = v.length > 2;
    }
    const dates = page.lines.flatMap((l) => l.text.match(/20\d\d\.\d\d\.\d\d/g) || []).sort();
    r.end = dates[dates.length - 1] || '';
    const local = find(/지방소득세/), decided = local && find(/결정세액$/, local.y), cur = decided && find(/주\(현\)근무지/, decided.y);
    const inc = local && all.find((t) => /소득세$/.test(t.t) && !/지방/.test(t.t) && Math.abs(t.y - local.y) <= 6 && t.x1 < local.x0);
    if (cur && inc) {
      const col = (t) => MONEY.test(t.t) && t.x0 >= inc.x0 - 15 && t.x1 <= local.x0 - 4;
      const at = (y) => { const t = near(y).find(col); return t ? money(t.t) : 0; };
      r.decided = at(decided.y);
      r.paidNow = at(cur.y);
      r.paidPrev = all.filter((t) => col(t) && t.y > decided.y + 6 && t.y < cur.y - 6).reduce((a, t) => a + money(t.t), 0);
      const rest = find(/차감징수세액/, cur.y);
      const diff = rest && near(rest.y).find(col);
      r.checked = !diff || Math.abs(r.decided - r.paidPrev - r.paidNow - money(diff.t)) < 10;
      r.taxOk = true;
    }
    return r;
  }
  function receiptSecond(page) {
    const all = phrases(page);
    const left = all.filter((t) => MONEY.test(t.t) && t.x1 < page.w * 0.49);
    const get = (re, d) => {
      const lab = all.find((t) => re.test(t.t) && t.x0 < page.w * 0.3);
      if (!lab) return 0;
      const c = left.filter((t) => Math.abs(t.y - lab.y) <= d && t.x0 > lab.x0).sort((a, b) => Math.abs(a.y - lab.y) - Math.abs(b.y - lab.y));
      return c.length ? money(c[0].t) : 0;
    };
    return { salary: get(/^\D{0,2}총급여/, 4), pension: get(/국민연금보험료/, 10), health: get(/건강보험료/, 10), employ: get(/고용보험료/, 10) };
  }

  /* ---------- 4. 홈택스 간소화 ---------- */
  function simpleTitle(page) {
    const top = squash(page.lines.filter((l) => l.y < page.h * 0.3).map((l) => l.text).join(''));
    if (!/공제증명서류/.test(top)) return null;
    const m = top.match(/공제증명서류.*?\[(.+?)\]/);
    return { title: m ? m[1] : '', year: Number((top.match(/(20\d\d)년귀속/) || [])[1]) || 0 };
  }
  const CARD_COL = [[/^일반/, 'normal'], [/^전통시장/, 'market'], [/^대중교통/, 'transit'], [/^(문화|도서)/, 'culture'], [/^주택임차/, 'house'], [/^합계/, 'total']];
  function cardSummary(page) {
    const i = page.lines.findIndex((l) => /^일반.*전통시장.*대중교통.*합계금액$/.test(l.text));
    if (i < 0) return null;
    const head = page.lines[i].tokens.map((t) => (CARD_COL.find((c) => c[0].test(t.t)) || [])[1]).filter(Boolean);
    const row = page.lines.slice(i + 1, i + 4).find((l) => l.nums.length);
    if (!row || row.nums.length !== head.length) return { bad: true };
    const o = {}; head.forEach((k, n) => { o[k] = money(row.nums[n].t); });
    const s = ['normal', 'market', 'transit', 'culture', 'house'].reduce((a, k) => a + (o[k] || 0), 0);
    return s === o.total ? o : { bad: true };
  }
  const TOTAL = /인별합계금액/;
  const SUM = /(인별합계금액|총?합계)/;

  /* ---------- 5. 여러 파일을 합쳐 항목 목록으로 ---------- */
  function analyze(files) {
    const receipts = [], simple = [], warnings = [], skipped = [], items = [];
    for (const f of files) {
      let hit = false;
      if (!f.pages.some((p) => p.lines.length)) { warnings.push(`${f.name}: 글자를 읽을 수 없습니다. 스캔한 그림이면 홈택스에서 받은 PDF로 다시 넣어 주세요.`); continue; }
      for (const p of f.pages) {
        const t = p.lines.map((l) => l.text).join('');
        const s = simpleTitle(p);
        if (s) { simple.push({ ...s, page: p, who: person(p), file: f.name }); hit = true; }
        else if (/근로소득원천징수영수증/.test(t) && /근무처명/.test(t) && /결정세액/.test(t)) { receipts.push({ ...receiptFirst(p), who: person(p), file: f.name }); hit = true; }
        else if (/차감소득금액/.test(t) && /근로소득공제/.test(t) && receipts.length && receipts[receipts.length - 1].file === f.name) { receipts[receipts.length - 1].second = receiptSecond(p); hit = true; }
      }
      if (!hit) warnings.push(`${f.name}: 근로소득원천징수영수증이나 홈택스 간소화 PDF가 아니어서 건너뛰었습니다.`);
    }

    /* 본인: 원천징수영수증 소득자 → 4대보험 가입자 → 첫 쪽 */
    const insured = simple.find((s) => /건강보험료|국민연금|고용보험료/.test(s.title) && s.who);
    const self = (receipts.find((r) => r.who) || insured || simple.find((s) => s.who) || {}).who || null;
    const isSelf = (w) => !w || !self || (w.name === self.name && w.year === self.year);
    const people = new Map();
    const add = (o) => { if (o.amount) items.push({ on: true, note: '', who: '', ...o }); };

    /* 원천징수영수증 */
    const names = new Set(receipts.filter((r) => r.who).map((r) => r.who.name));
    if (names.size > 1) warnings.push('서로 다른 사람의 원천징수영수증이 섞여 있습니다. 한 사람 것만 넣어 주세요.');
    const whole = receipts.find((r) => r.hasPrev);            // 전 직장까지 합산된 영수증이 있으면 그것만 쓴다
    const use = whole ? [whole] : receipts;
    if (whole && receipts.length > 1) warnings.push('전 직장 급여까지 합친 원천징수영수증이 있어 그 금액만 썼습니다.');
    for (const r of use) {
      const g = '원천징수영수증', x = r.second || {}, left = r.end && r.end < `${r.end.slice(0, 4)}.12.31`;
      const salary = x.salary || r.salary;
      if (!salary) warnings.push(`${r.file}: 총급여를 찾지 못했습니다. 직접 넣어 주세요.`);
      if (r.end && Number(r.end.slice(0, 4)) !== YEAR) warnings.push(`${r.file}: ${r.end.slice(0, 4)}년 자료입니다. 이 계산기는 ${YEAR}년 세법으로 계산합니다.`);
      add({ group: g, label: left ? '총급여 (퇴사한 직장)' : '총급여', field: 'salary', amount: salary });
      // 중도퇴사로 이미 정산한 직장은 결정세액이 실제로 낸 세금이다
      if (!r.taxOk) warnings.push(`${r.file}: 이미 낸 소득세를 찾지 못했습니다. 직접 넣어 주세요.`);
      else {
        add({ group: g, label: left && !r.hasPrev ? '이미 낸 소득세 (퇴사할 때 정산된 결정세액)' : '이미 낸 소득세', field: 'paid', amount: left && !r.hasPrev ? r.decided : r.paidNow + r.paidPrev });
        if (!r.checked) warnings.push(`${r.file}: 결정세액과 기납부세액이 서로 맞지 않습니다. 이미 낸 소득세를 확인하세요.`);
      }
      add({ group: g, label: '국민연금', field: 'pension', amount: x.pension });
      add({ group: g, label: '건강·장기요양보험', field: 'health', amount: x.health });
      add({ group: g, label: '고용보험', field: 'health', amount: x.employ });
    }
    const fromReceipt = (f) => items.some((i) => i.group === '원천징수영수증' && i.field === f);
    const pensionDone = fromReceipt('pension'), healthDone = fromReceipt('health');

    /* 간소화 */
    const years = new Set(simple.map((s) => s.year).filter((y) => y && y !== YEAR));
    if (years.size) warnings.push(`간소화 자료가 ${[...years].join(', ')}년 귀속입니다. 이 계산기는 ${YEAR}년 세법으로 계산합니다.`);
    const seen = new Set(), read = new Set(), pending = [];
    for (const s of simple) {
      const p = s.page, k = s.title, who = s.who ? s.who.name : '', g = '간소화';
      if (s.who && !isSelf(s.who)) people.set(who + s.who.year, s.who);
      const sig = p.lines.map((l) => l.text).join('');
      if (seen.has(sig)) continue; seen.add(sig);             // 같은 파일을 두 번 넣은 경우
      const key = k + who;
      const put = (o) => { read.add(key); add({ group: g, who, ...o }); };
      const total = lastMoney(p, TOTAL) ?? lastMoney(p, SUM);
      const age = s.who ? YEAR - s.who.year : 0;
      let done = true;

      if (/^(건강보험료|고용보험료)/.test(k)) {
        if (total !== null) put({ label: k, field: 'health', amount: total, on: !healthDone, note: healthDone ? '원천징수영수증 금액을 썼습니다' : '' }); else done = false;
      } else if (/^국민연금/.test(k)) {
        if (total !== null) put({ label: k, field: 'pension', amount: total, on: !pensionDone, note: pensionDone ? '원천징수영수증 금액을 썼습니다' : '' }); else done = false;
      } else if (/보장성보험/.test(k)) {
        const dis = lastMoney(p, /장애인전용보장성보험인별합계금액/), gen = lastMoney(p, /^보장성보험인별합계금액/);
        // 피보험자별로 나눠야 기본공제 대상이 아닌 가족의 보험료를 뺄 수 있다
        const rows = p.lines.map((l) => ({ m: l.text.match(/^(장애인)?.*\d{6}-[\d*]{7}([^\d*(]+)/), n: l.nums })).filter((x) => x.m && x.n.length)
          .map((x) => ({ dis: !!x.m[1], name: x.m[2], v: money(x.n[x.n.length - 1].t) }));
        if (total !== null && rows.length && rows.reduce((a, x) => a + x.v, 0) === total) {
          const by = new Map();
          rows.forEach((x) => { const q = x.name + x.dis; by.has(q) ? by.get(q).v += x.v : by.set(q, { ...x }); });
          by.forEach((x) => put({ who: x.name, label: x.dis ? '장애인전용보험' : '보장성보험', field: x.dis ? 'insuranceDisabled' : 'insurance', amount: x.v, note: self && x.name !== self.name ? '이 사람이 기본공제 대상이 아니면 체크를 빼세요' : '' }));
        } else if (dis !== null || gen !== null) { put({ label: '보장성보험', field: 'insurance', amount: gen || 0 }); put({ label: '장애인전용보험', field: 'insuranceDisabled', amount: dis || 0 }); }
        else if (total !== null) {
          const d = p.lines.filter((l) => /^장애인/.test(l.text) && l.nums.length && !SUM.test(l.text)).reduce((a, l) => a + money(l.nums[l.nums.length - 1].t), 0);
          put({ label: '보장성보험', field: 'insurance', amount: total - d }); put({ label: '장애인전용보험', field: 'insuranceDisabled', amount: d });
        } else done = false;
      } else if (/^의료비/.test(k) || /^실손의료보험금/.test(k)) {
        // 본인, 1월 1일 기준 6세 이하, 연말 기준 65세 이상은 한도 없는 칸
        const young = s.who && (s.who.year > YEAR - 7 || (s.who.year === YEAR - 7 && s.who.md > '0101'));
        const field = isSelf(s.who) || young || age >= 65 ? 'mSpecial' : 'mGeneral';
        if (/^실손/.test(k)) { if (total !== null) put({ label: '실손보험금 (의료비에서 차감)', field, amount: -total }); else done = false; }
        else if (total !== null) {
          const glass = lastMoney(p, /안경구입비인별합계금액/) || 0, care = lastMoney(p, /산후조리원인별합계금액/) || 0, ivf = lastMoney(p, /난임.*인별합계금액/) || 0;
          put({ label: '의료비', field, amount: total - glass - care - ivf });
          put({ label: '안경·렌즈', field, amount: Math.min(glass, 500000), note: glass > 500000 ? '1인당 50만원까지' : '' });
          put({ label: '산후조리원', field, amount: Math.min(care, 2000000), note: care > 2000000 ? '출산 1회당 200만원까지' : '' });
          put({ label: '난임시술비', field: 'mInfertility', amount: ivf });
        } else done = false;
      } else if (/^(신용카드|직불카드|현금영수증)/.test(k)) {
        const c = cardSummary(p), main = /^신용카드/.test(k) ? 'cCredit' : 'cDebit', nm = /^신용/.test(k) ? '신용카드' : /^직불/.test(k) ? '체크카드 등' : '현금영수증';
        if (c && !c.bad) {
          put({ label: nm, field: main, amount: c.normal });
          put({ label: nm + ' 전통시장', field: 'cMarket', amount: c.market }); put({ label: nm + ' 대중교통', field: 'cTransit', amount: c.transit });
          put({ label: nm + ' 문화체육', field: 'cCulture', amount: c.culture });
          put({ label: '주택임차료 현금영수증', field: 'cDebit', amount: c.house, note: '월세 세액공제를 받으면 체크를 빼세요' });
          read.add(key);
        } else done = false;                                  // 월별 내역 쪽은 집계 쪽과 같은 금액이라 쓰지 않는다
      } else if (total !== null && /^연금저축/.test(k)) put({ label: '연금저축', field: 'pensionSavings', amount: total });
      else if (total !== null && /^퇴직연금/.test(k)) put({ label: '퇴직연금', field: 'irp', amount: total });
      else if (total !== null && /^주택임차차입금/.test(k)) put({ label: '전월세 대출 원리금', field: 'lease', amount: total });
      else if (total !== null && /^장기주택저당차입금/.test(k)) put({ label: '주택담보대출 이자', field: 'mortgage', amount: total, note: '대출 조건은 직접 고르세요' });
      else if (total !== null && /^주택마련저축|^주택청약/.test(k)) put({ label: '주택청약종합저축', field: 'subscription', amount: total });
      else if (total !== null && /^월세/.test(k)) put({ label: '월세', field: 'rent', amount: total });
      else if (total !== null && /국민성장/.test(k)) put({ label: '국민성장펀드', field: 'growthFund', amount: total });
      else if (total !== null && /^(교육비|학자금)/.test(k)) {
        const type = isSelf(s.who) ? 'self' : age >= 19 ? 'univ' : 'school';
        put({ label: '교육비', field: 'edu', type, amount: total, note: type === 'univ' ? '대학원비는 공제되지 않습니다' : '' });
      } else if (total !== null && /^기부금/.test(k)) {
        const KIND = [[/정치자금/, 'dPolitical', '정치자금'], [/고향사랑/, 'dHometown', '고향사랑기부금'], [/특례|법정/, 'dSpecial', '특례기부금'], [/종교단체(?!외)/, 'dReligious', '종교단체 기부금'], [/일반|지정/, 'dGeneral', '일반기부금']];
        const got = p.lines.filter((l) => l.nums.length && !SUM.test(l.text)).map((l) => ({ k: KIND.find((q) => q[0].test(l.text)), v: money(l.nums[l.nums.length - 1].t) })).filter((q) => q.k);
        if (got.reduce((a, q) => a + q.v, 0) === total) got.forEach((q) => put({ label: q.k[2], field: q.k[1], amount: q.v }));
        else done = false;                                    // 종류별 합이 맞지 않으면 추측하지 않는다
      } else done = false;

      if (done) read.add(key); else pending.push({ key, text: `${k || '제목을 알 수 없는 쪽'}${who ? ` (${who})` : ''} · ${p.no}쪽` });
    }
    // 이어지는 쪽(앞쪽에서 이미 읽은 항목)은 빼고, 정말 못 읽은 것만 알린다
    pending.forEach((q) => { if (!read.has(q.key) && !skipped.includes(q.text)) skipped.push(q.text); });
    return { items, self, people: [...people.values()], warnings, skipped };
  }

  root.PdfRead = { readPages, analyze };
})(window);
