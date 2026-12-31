// api/isca.js — Vercel Serverless Function
// GET /api/isca?range=7 dias  (ou ?start=AAAA-MM-DD&end=AAAA-MM-DD)
//
// Dados SÓ do funil "Isca Gratuita" (https://academialucrativabonus.vercel.app).
// Não usa nem altera nada do funil Webinário (api/data.js e api/webinar-*).
//
// Cruza:
//   - Planilha "Isca Gratuita- Leads- Funil" (leads, eventos e visitas), lida pelo
//     próprio site, que só responde a quem está logado neste painel
//   - Meta Graph API, apenas as campanhas deste funil: as que têm a palavra ISCA
//     no nome ou cujo nome/ID chegou no utm_campaign de uma visita ou lead
//
// Variáveis de ambiente:
//   ISCA_PAINEL_URL       (opcional) endereço de leitura do site
//   META_ACCESS_TOKEN, META_AD_ACCOUNT_ID, META_API_VERSION (as mesmas do painel)

const PAINEL_URL = process.env.ISCA_PAINEL_URL || 'https://academialucrativabonus.vercel.app/api/funil/painel';
const API_VERSION = process.env.META_API_VERSION || 'v20.0';

// ---------- datas: sempre o dia no horário de Brasília, como AAAA-MM-DD ----------
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => d.toISOString().slice(0, 10);
const addDays = (iso, n) => isoOf(new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000));

export function janela({ range, start, end }, agora = Date.now()) {
  const ehDia = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(Date.parse(`${s}T00:00:00Z`));
  if (ehDia(start) && ehDia(end)) return start <= end ? { since: start, until: end } : { since: end, until: start };
  const hoje = isoOf(new Date(agora - 3 * 3600000));
  const [y, m] = hoje.split('-').map(Number);
  const dow = new Date(`${hoje}T00:00:00Z`).getUTCDay();
  switch (range) {
    case 'Hoje': return { since: hoje, until: hoje };
    case 'Ontem': return { since: addDays(hoje, -1), until: addDays(hoje, -1) };
    case 'Essa Semana': return { since: addDays(hoje, -dow), until: hoje };
    case 'Esse Mês': return { since: `${y}-${pad(m)}-01`, until: hoje };
    case 'Mês Passado': return { since: isoOf(new Date(Date.UTC(y, m - 2, 1))), until: isoOf(new Date(Date.UTC(y, m - 1, 0))) };
    case '14 dias': return { since: addDays(hoje, -14), until: hoje };
    case '30 dias': return { since: addDays(hoje, -30), until: hoje };
    case '90 dias': return { since: addDays(hoje, -90), until: hoje };
    default: return { since: addDays(hoje, -7), until: hoje };
  }
}

// "31/12/2026 02:15:51" -> { iso, hora, rotulo }
export function lerData(raw) {
  const m = String(raw || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\D+(\d{1,2}):\d{2})?/);
  if (!m) return null;
  const hora = m[4] == null ? null : Number(m[4]);
  return { iso: `${m[3]}-${pad(m[2])}-${pad(m[1])}`, hora, rotulo: `${pad(m[1])}/${pad(m[2])}${hora == null ? '' : ` · ${pad(hora)}h`}` };
}

// ---------- qualificação: mesmas faixas do painel ----------
export function valorFaturamento(raw) {
  const s = String(raw || '').trim();
  const nums = s.replace(/(\d)\.(\d{3})(?!\d)/g, '$1$2').match(/\d+(?:[.,]\d+)?/g);
  if (!nums) return null;
  let v = Math.min(...nums.map((n) => parseFloat(n.replace(',', '.'))));
  if (/mil\b|\d\s*k\b/i.test(s) && v < 1000) v *= 1000;
  return /^até/i.test(s) ? v - 1 : v; // "Até R$ 30 mil" fica abaixo da faixa de 30 mil
}
function qualificacao(v) {
  if (v == null) return { qual: 'Sem dado de faturamento', qualBg: '#f3f4f6', qualColor: '#6b7280' };
  if (v >= 150000) return { qual: 'Ultra Qualif. (+150k)', qualBg: '#f5f3ff', qualColor: '#7c3aed' };
  if (v >= 50000) return { qual: 'Qualificado (+50k)', qualBg: '#eff6ff', qualColor: '#2563eb' };
  if (v >= 30000) return { qual: 'Semi Qualif. (+30k)', qualBg: '#fffbeb', qualColor: '#b45309' };
  return { qual: 'Não Qualificado', qualBg: '#f9fafb', qualColor: '#6b7c72' };
}

const brl = (n) => (n == null || isNaN(n) ? '-' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const pct = (n) => (n == null || isNaN(n) ? '-' : `${n.toFixed(2)}%`);
const div = (a, b) => (a != null && b ? a / b : null);
const taxa = (a, b) => (a != null && b ? (a / b) * 100 : null);
export const normTag = (s) => String(s || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9]+/g, ' ').trim();
const semMacro = (s) => (/\{\{.*\}\}/.test(s || '') ? '' : String(s || '').trim());
const CORES = ['#7c3aed', '#2563eb', '#16a34a', '#f59e0b', '#0891b2', '#dc2626'];
const iniciais = (nome) => { const p = nome.trim().split(/\s+/); return ((p[0] || '?')[0] + (p[1] ? p[1][0] : '')).toUpperCase(); };

// ---------- DDD -> UF ----------
const UF = {
  SP: ['São Paulo', 'Sudeste', 11, 12, 13, 14, 15, 16, 17, 18, 19], RJ: ['Rio de Janeiro', 'Sudeste', 21, 22, 24], ES: ['Espírito Santo', 'Sudeste', 27, 28],
  MG: ['Minas Gerais', 'Sudeste', 31, 32, 33, 34, 35, 37, 38], PR: ['Paraná', 'Sul', 41, 42, 43, 44, 45, 46], SC: ['Santa Catarina', 'Sul', 47, 48, 49],
  RS: ['Rio Grande do Sul', 'Sul', 51, 53, 54, 55], DF: ['Distrito Federal', 'Centro-Oeste', 61], GO: ['Goiás', 'Centro-Oeste', 62, 64], TO: ['Tocantins', 'Norte', 63],
  MT: ['Mato Grosso', 'Centro-Oeste', 65, 66], MS: ['Mato Grosso do Sul', 'Centro-Oeste', 67], AC: ['Acre', 'Norte', 68], RO: ['Rondônia', 'Norte', 69],
  BA: ['Bahia', 'Nordeste', 71, 73, 74, 75, 77], SE: ['Sergipe', 'Nordeste', 79], PE: ['Pernambuco', 'Nordeste', 81, 87], AL: ['Alagoas', 'Nordeste', 82],
  PB: ['Paraíba', 'Nordeste', 83], RN: ['Rio Grande do Norte', 'Nordeste', 84], CE: ['Ceará', 'Nordeste', 85, 88], PI: ['Piauí', 'Nordeste', 86, 89],
  PA: ['Pará', 'Norte', 91, 93, 94], AM: ['Amazonas', 'Norte', 92, 97], RR: ['Roraima', 'Norte', 95], AP: ['Amapá', 'Norte', 96], MA: ['Maranhão', 'Nordeste', 98, 99],
};
const ufDoTelefone = (raw) => {
  let s = String(raw || '').replace(/\D/g, '');
  if (s.startsWith('55') && s.length > 11) s = s.slice(2);
  if (s.length < 10) return null;
  const ddd = Number(s.slice(0, 2));
  return Object.keys(UF).find((k) => UF[k].includes(ddd)) || null;
};

// ---------- Meta ----------
async function meta(params) {
  const token = process.env.META_ACCESS_TOKEN, conta = process.env.META_AD_ACCOUNT_ID;
  if (!token || !conta) return { ok: false, motivo: 'Meta sem credenciais', rows: [] };
  const act = conta.startsWith('act_') ? conta : `act_${conta}`;
  let url = `https://graph.facebook.com/${API_VERSION}/${act}/insights?${new URLSearchParams({ limit: '200', ...params, access_token: token })}`;
  const rows = [];
  try {
    for (let pagina = 0; url && pagina < 25; pagina++) {
      const r = await fetch(url);
      const j = await r.json();
      if (!r.ok || j.error) return { ok: false, motivo: j.error?.message || `HTTP ${r.status}`, rows: [] };
      rows.push(...(j.data || []));
      url = j.paging?.next || '';
    }
    return { ok: true, rows };
  } catch {
    return { ok: false, motivo: 'Meta não respondeu', rows: [] };
  }
}
const num = (v) => parseFloat(v || '0') || 0;
const gasto = (rows) => rows.reduce((a, r) => ({
  spend: a.spend + num(r.spend), impressions: a.impressions + num(r.impressions), clicks: a.clicks + num(r.clicks), link: a.link + num(r.inline_link_clicks),
}), { spend: 0, impressions: 0, clicks: 0, link: 0 });

// O site confirma com este painel que a sessão é válida antes de entregar os leads.
async function lerPlanilha(cookies) {
  const sessao = decodeURIComponent((/(?:^|;\s*)dash_session=([^;]+)/.exec(cookies || '') || [])[1] || '');
  if (!sessao) return { erro: 'Entre de novo no painel para ver este funil.' };
  try {
    const r = await fetch(PAINEL_URL, { headers: { Authorization: `Bearer ${sessao}`, Accept: 'application/json' } });
    if (r.status === 401) return { erro: 'Sua sessão não foi aceita. Saia e entre de novo no painel.' };
    if (r.status === 503) return { erro: 'Falta criar a variável GOOGLE_PAINEL_SEGREDO na Vercel do site (funil-gestao-fitness) e publicar o site de novo.' };
    if (r.status === 403) return { erro: 'A chave GOOGLE_PAINEL_SEGREDO, na Vercel do site, não confere com SEGREDO_PAINEL do Apps Script.' };
    if (!r.ok) return { erro: `A planilha do funil não respondeu (HTTP ${r.status}).` };
    return { dados: await r.json() };
  } catch {
    return { erro: 'A planilha do funil não respondeu.' };
  }
}

// ---------- conta tudo do período (sem rede, para poder testar) ----------
export function montar({ dados, since, until, campanhasMeta, diarioMeta, anunciosMeta, metaOk, metaMotivo }) {
  const noPeriodo = (d) => d && d.iso >= since && d.iso <= until;
  const leads = dados.leads.map((l) => ({ ...l, quando: lerData(l.data) })).filter((l) => noPeriodo(l.quando)).map((l, i) => {
    const fat = valorFaturamento(l.faturamento);
    return { ...l, i, fat, campanha: semMacro(l.campanha), criativo: semMacro(l.criativo) };
  });
  const eventos = dados.eventos.map((e) => ({ ...e, quando: lerData(e.data) })).filter((e) => noPeriodo(e.quando));
  // Cada pessoa conta uma vez por evento; sem cadastro, vale cada clique.
  const pessoas = (nome) => {
    const lista = eventos.filter((e) => e.evento === nome);
    return new Set(lista.map((e, i) => e.id || `sem-${i}`)).size;
  };
  const visitas = (pagina) => dados.visitas.filter((v) => v.pagina === pagina && noPeriodo(lerData(v.dia))).reduce((a, v) => a + v.total, 0);
  const inicioDaContagem = dados.visitas.map((v) => lerData(v.dia)?.iso).filter(Boolean).sort()[0] || null;

  const g = gasto(campanhasMeta);
  const temGasto = metaOk && campanhasMeta.length > 0;
  const invest = metaOk ? g.spend : null;
  const total = leads.length;
  const qualif = leads.filter((l) => l.fat >= 50000).length;
  const v = { inicio: visitas('Página inicial'), horarios: visitas('Página de horários'), oferta: visitas('Página de acesso grátis'), agendado: visitas('Página depois do agendamento'), comunidade: visitas('Página da comunidade') };
  const pre = pessoas('Agendou');
  const custo = (n) => (temGasto ? brl(div(g.spend, n)) : '-');

  // campanhas
  const grupos = new Map();
  const grupo = (chave, camp) => {
    if (!grupos.has(chave)) grupos.set(chave, { camp, total: 0, semi: 0, q50: 0, ultra: 0, rows: [] });
    return grupos.get(chave);
  };
  const chaveDe = (utm) => {
    const achada = campanhasMeta.find((c) => c.campaign_id === utm || normTag(c.campaign_name) === normTag(utm));
    return achada ? [achada.campaign_id, achada.campaign_name] : [normTag(utm), utm || '(sem campanha)'];
  };
  campanhasMeta.forEach((c) => grupo(c.campaign_id, c.campaign_name).rows.push(c));
  leads.forEach((l) => {
    const c = grupo(...chaveDe(l.campanha));
    c.total += 1;
    if (l.fat >= 150000) c.ultra += 1; else if (l.fat >= 50000) c.q50 += 1; else if (l.fat >= 30000) c.semi += 1;
  });
  const lista = [...grupos.values()].map((c) => ({ ...c, qualif: c.q50 + c.ultra, g: c.rows.length ? gasto(c.rows) : null }));
  const maxQ = Math.max(1, ...lista.map((c) => c.qualif));
  const campaignsList = lista.sort((a, b) => b.qualif - a.qualif || b.total - a.total).map((c) => ({
    camp: c.camp, leadsQualif: String(c.qualif), leadsQualifBarWidth: `${Math.round((c.qualif / maxQ) * 100)}%`, totalLeads: String(c.total),
    rawTotal: c.total, rawQualif: c.qualif, rawSemi: c.semi, rawQ50: c.q50, rawUltra: c.ultra, rawSpend: c.g ? c.g.spend : null,
    invest: c.g ? brl(c.g.spend) : '-', custoLead: c.g ? brl(div(c.g.spend, c.total)) : '-',
    ctr: c.g ? pct(taxa(c.g.clicks, c.g.impressions)) : '-', cpc: c.g ? brl(div(c.g.spend, c.g.clicks)) : '-',
    txQualif: pct(taxa(c.qualif, c.total) ?? 0), txQualifBg: c.qualif ? '#dcfce7' : '#f5f3ff', txQualifColor: c.qualif ? '#15803d' : '#7c3aed',
  }));

  // criativos
  const porCriativo = new Map();
  leads.forEach((l) => {
    const k = normTag(l.criativo);
    if (!porCriativo.has(k)) porCriativo.set(k, { nome: l.criativo || '(sem criativo)', camp: l.campanha || '(sem campanha)', leads: 0, qualif: 0 });
    const c = porCriativo.get(k);
    c.leads += 1;
    if (l.fat >= 50000) c.qualif += 1;
  });
  const creativesList = [...porCriativo.entries()].sort(([, a], [, b]) => b.qualif - a.qualif || b.leads - a.leads).slice(0, 6).map(([k, c], i) => {
    const rows = k ? anunciosMeta.filter((a) => normTag(a.ad_name) === k || a.ad_id === c.nome) : [];
    const m = rows.length ? gasto(rows) : null;
    const cplq = m ? div(m.spend, c.qualif) : null;
    return {
      rank: i + 1, rankBg: ['#16a34a', '#2563eb'][i] || '#94a3b8', cardBg: i ? '#f9fbf9' : '#f6fdf8', cardBorder: i ? '#e8ece8' : '#bbf7d0',
      tag: c.qualif ? 'COM LEAD QUALIF.' : 'SEM LEAD QUALIF.', tagBg: c.qualif ? '#dcfce7' : '#fef3c7', tagColor: c.qualif ? '#15803d' : '#b45309',
      nome: c.nome, camp: c.camp, cpl: m ? brl(div(m.spend, c.leads)) : '-', cplq: brl(cplq), cplqColor: cplq != null ? '#16a34a' : '#93a29a',
      qualif: String(c.qualif), invest: m ? brl(m.spend) : '-', ctr: m ? pct(taxa(m.clicks, m.impressions)) : '-', leads: String(c.leads),
    };
  });

  // por dia, por hora e por estado
  const dias = [];
  for (let d = since; d <= until && dias.length < 800; d = addDays(d, 1)) dias.push(d);
  // O gráfico comporta 12 barras: em períodos longos, cada barra soma alguns dias.
  const diasPorBarra = Math.ceil(dias.length / 12);
  const barras = dias.filter((_, i) => i % diasPorBarra === 0).map((de) => ({ de, ate: addDays(de, diasPorBarra - 1) }));
  const leadsPerDay = barras.map(({ de, ate }) => {
    const daBarra = leads.filter((l) => l.quando.iso >= de && l.quando.iso <= ate);
    const ultra = daBarra.filter((l) => l.fat >= 150000).length, q = daBarra.filter((l) => l.fat >= 50000).length - ultra;
    return { date: de, label: de.slice(5), naoQualif: daBarra.length - q - ultra, qualif: q, ultra, total: daBarra.length };
  });
  const dailySpend = barras.map(({ de, ate }) => ({ date: de, label: de.slice(5), spend: gasto(diarioMeta.filter((r) => r.date_start >= de && r.date_start <= ate)).spend }));
  const comHora = leads.filter((l) => l.quando.hora != null);
  const hourlyDistribution = [['madrugada', 0, 8], ['manha', 8, 12], ['tarde', 12, 18], ['noite', 18, 24]].map(([key, de, ate]) => {
    const count = comHora.filter((l) => l.quando.hora >= de && l.quando.hora < ate).length;
    return { key, count, pct: taxa(count, comHora.length) || 0 };
  });
  const ufs = leads.map((l) => ufDoTelefone(l.whatsapp));
  const comUf = ufs.filter(Boolean);
  const leadsByState = [...new Set(comUf)].map((uf) => {
    const count = comUf.filter((u) => u === uf).length;
    return { uf, nome: UF[uf][0], regiao: UF[uf][1], count, pct: Math.round((count / comUf.length) * 100) };
  }).sort((a, b) => b.count - a.count);

  return {
    funnel: 'isca', configured: true,
    kpis: {
      investimento: brl(invest), investimentoValor: invest || 0, impressoes: metaOk ? g.impressions : null, cliques: metaOk ? g.clicks : null,
      leads: total, leadsQualificados: qualif, cpl: custo(total), cplQualificado: custo(qualif),
      ctr: pct(taxa(g.clicks, g.impressions)), cpc: brl(div(g.spend, g.clicks)), cpm: brl(g.impressions ? (g.spend / g.impressions) * 1000 : null),
      pageViews: v.inicio, connectRate: pct(taxa(v.inicio, g.link)), txLead: pct(taxa(total, v.inicio)),
    },
    isca: {
      visitas: v, preAgendamentos: pre, ligueAgora: pessoas('Pediu ligação imediata'),
      workshop: pessoas('Entrou no grupo do workshop'), comunidade: pessoas('Entrou na comunidade'),
      custoVisita: custo(v.inicio), custoPre: custo(pre), txHorarios: pct(taxa(v.horarios, total)), txPre: pct(taxa(pre, v.horarios)),
      campanhas: campanhasMeta.map((c) => c.campaign_name), inicioDaContagem,
    },
    leadsList: leads.slice().sort((a, b) => (a.quando.iso === b.quando.iso ? b.i - a.i : a.quando.iso < b.quando.iso ? 1 : -1)).map((l) => ({
      nome: l.nome, initials: iniciais(l.nome), avatarBg: CORES[l.i % CORES.length], camp: l.campanha || '(sem campanha)',
      renda: l.faturamento || '-', cargo: l.papel || '-', ...qualificacao(l.fat), data: l.quando.rotulo,
    })),
    creativesList, campaignsList, dailySpend, leadsPerDay, diasPorBarra, hourlyDistribution,
    leadsByState, leadsByStateTotal: comUf.length, leadsSemDDD: total - comUf.length,
    meta: { connected: metaOk, error: metaOk ? null : metaMotivo }, range: { since, until },
    updatedAt: new Date().toISOString(),
  };
}

export default async function handler(req, res) {
  const { since, until } = janela(req.query || {});
  const time_range = JSON.stringify({ since, until });
  const campos = 'campaign_id,campaign_name,spend,impressions,clicks,inline_link_clicks';
  const [planilha, todas] = await Promise.all([lerPlanilha(req.headers && req.headers.cookie), meta({ level: 'campaign', fields: campos, time_range })]);
  if (planilha.erro) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).json({ funnel: 'isca', configured: false, message: planilha.erro, range: { since, until } });
  }
  const { dados } = planilha;
  const utms = new Set([...dados.visitas, ...dados.leads].map((x) => semMacro(x.campanha)).filter(Boolean).flatMap((u) => [u, normTag(u)]));
  const campanhasMeta = todas.rows.filter((c) => utms.has(c.campaign_id) || utms.has(normTag(c.campaign_name)) || /\bISCA\b/.test(normTag(c.campaign_name)));
  let diario = { rows: [] }, anuncios = { rows: [] };
  if (campanhasMeta.length) {
    const filtering = JSON.stringify([{ field: 'campaign.id', operator: 'IN', value: campanhasMeta.map((c) => c.campaign_id) }]);
    [diario, anuncios] = await Promise.all([
      meta({ level: 'campaign', fields: 'campaign_id,spend', time_range, time_increment: '1', filtering }),
      meta({ level: 'ad', fields: 'ad_id,ad_name,spend,impressions,clicks', time_range, filtering }),
    ]);
  }
  res.setHeader('Cache-Control', 's-maxage=20, stale-while-revalidate=40');
  return res.status(200).json(montar({ dados, since, until, campanhasMeta, diarioMeta: diario.rows, anunciosMeta: anuncios.rows, metaOk: todas.ok, metaMotivo: todas.motivo }));
}
