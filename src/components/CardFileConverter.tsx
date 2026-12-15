import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import { Upload, FileSearch, Download, Search, ShieldCheck, AlertTriangle } from 'lucide-react';
import bobLogo from '../assets/bob-logo.png';
import { isT464, parseT464, buildT464Workbook, t464FileName, OUTPUT_COLUMNS } from '../utils/mastercardT464';
import { isRejection, parseRejections, buildRejectionWorkbook, rejFileName, REJ_COLUMNS } from '../utils/mastercardRejection';

interface Props { onHome: () => void }

interface Parsed {
  delimiter: string;
  groups: Record<string, string[][]>; // record type -> rows (fields after the type)
  order: string[];
  total: number;
}

const PAGE_SIZE = 100;

function looksBinary(text: string) {
  const sample = text.slice(0, 4000);
  let bad = 0;
  for (let i = 0; i < sample.length; i++) {
    const c = sample.charCodeAt(i);
    if ((c < 9 || (c > 13 && c < 32)) || c === 0xfffd) bad++;
  }
  return sample.length > 0 && bad / sample.length > 0.05;
}

function parseText(text: string): Parsed | null {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim() !== '');
  if (lines.length === 0) return null;
  const sample = lines.slice(0, 50);
  const delimiter = ['|', '\t', ';', ','].map(d => ({ d, n: sample.reduce((a, l) => a + (l.split(d).length - 1), 0) })).sort((a, b) => b.n - a.n)[0];
  if (delimiter.n === 0) return null;
  const groups: Record<string, string[][]> = {};
  const order: string[] = [];
  for (const line of lines) {
    const f = line.split(delimiter.d);
    const type = /^[A-Za-z0-9]{2,6}$/.test(f[0]) ? f[0] : 'DATA';
    if (!groups[type]) { groups[type] = []; order.push(type); }
    groups[type].push(type === 'DATA' ? f : f.slice(1));
  }
  return { delimiter: delimiter.d, groups, order, total: lines.length };
}

// Mask card numbers (13-19 digits): keep first 6 and last 4
const maskPan = (v: string) => (/^\d{13,19}$/.test(v) ? v.slice(0, 6) + '*'.repeat(v.length - 10) + v.slice(-4) : v);

export default function CardFileConverter({ onHome }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [t464Files, setT464Files] = useState<{ name: string; text: string }[]>([]);
  const [t464Page, setT464Page] = useState(0);
  const [rejFiles, setRejFiles] = useState<{ name: string; text: string }[]>([]);
  const [error, setError] = useState('');
  const [active, setActive] = useState('');
  const [query, setQuery] = useState('');
  const [mask, setMask] = useState(true);
  const [page, setPage] = useState(0);

  const handleFiles = async (list: File[]) => {
    setError(''); setQuery(''); setPage(0); setT464Page(0);
    if (!list.length) return;
    try {
      // Mastercard ATM (T464) reports are fixed-width text: read byte-for-byte (latin-1) so positions stay exact
      const loaded = await Promise.all(list.map(async f => ({ name: f.name, buf: await f.arrayBuffer() })));
      const texts = loaded.map(f => ({ name: f.name, text: new TextDecoder('latin1').decode(f.buf) }));
      // Files are added to the ones already loaded (a file with the same name is replaced)
      const addTo = (prev: { name: string; text: string }[], add: { name: string; text: string }[]) =>
        [...prev.filter(p => !add.some(a => a.name === p.name)), ...add];
      const mc = texts.filter(t => isT464(t.text));
      const rj = texts.filter(t => !isT464(t.text) && isRejection(t.text));
      if (mc.length || rj.length) {
        setParsed(null);
        if (mc.length) { if (!rejFiles.length && !t464Files.length) setMask(true); setT464Files(p => addTo(p, mc)); }
        if (rj.length) { if (!rejFiles.length && !t464Files.length) setMask(false); setRejFiles(p => addTo(p, rj)); }
        return;
      }
      setT464Files([]); setRejFiles([]);
      const text = new TextDecoder('utf-8').decode(loaded[0].buf);
      if (looksBinary(text)) {
        setError('This looks like a binary file (not plain text), so it cannot be converted yet. Please share a sample so this format can be added.');
        return;
      }
      const result = parseText(text);
      if (!result) { setError('This file format was not recognised. Expected a Mastercard ATM report (FHDR/FREC/NREC lines) or a delimited text file.'); return; }
      setParsed(result);
      setActive(result.order[0]);
    } catch (e: any) {
      setError('Could not read the file: ' + e.message);
    }
  };

  const t464 = useMemo(() => (t464Files.length ? parseT464(t464Files, { maskCards: mask }) : null), [t464Files, mask]);
  const rej = useMemo(() => (rejFiles.length ? parseRejections(rejFiles, { maskCards: mask }) : null), [rejFiles, mask]);
  const downloadRej = async () => {
    const blob = await buildRejectionWorkbook(rej!);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = rejFileName(rej!);
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const t464Total = (k: string) => (t464 ? t464.records.reduce((a, r) => a + ((r[k] as number) ?? 0), 0) : 0);
  const fmt = (n: number) => n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const downloadT464 = async () => {
    const blob = await buildT464Workbook(t464!);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = t464FileName(t464!);
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const view = (v: string) => (mask ? maskPan(v) : v);
  const rows = parsed?.groups[active] ?? [];
  const width = rows.reduce((m, r) => Math.max(m, r.length), 0);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(r => r.some(c => c.toLowerCase().includes(q)));
  }, [rows, query]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const shown = filtered.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
  const header = ['#', ...Array.from({ length: width }, (_, i) => `Field ${i + 1}`)];

  const toAoa = (type: string) => {
    const r = parsed!.groups[type];
    const w = r.reduce((m, x) => Math.max(m, x.length), 0);
    return [['#', ...Array.from({ length: w }, (_, i) => `Field ${i + 1}`)], ...r.map((x, i) => [i + 1, ...x.map(view)])];
  };

  const baseName = fileName.replace(/\.[^.]+$/, '') || 'master_card_file';
  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    parsed!.order.forEach(t => {
      const ws = XLSX.utils.aoa_to_sheet(toAoa(t));
      XLSX.utils.book_append_sheet(wb, ws, t.slice(0, 31));
    });
    XLSX.writeFile(wb, `${baseName}_readable.xlsx`);
  };
  const exportCsv = () => {
    const ws = XLSX.utils.aoa_to_sheet(toAoa(active));
    const blob = new Blob([XLSX.utils.sheet_to_csv(ws)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${baseName}_${active}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const trailer = parsed?.groups['TLTL']?.[0];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans antialiased text-slate-800" id="converter-page">
      <header className="bg-white border-b border-slate-200 sticky top-0 z-50 shadow-xs">
        <div className="max-w-7xl mx-auto px-6 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img src={bobLogo} alt="Bank of Bhutan" className="h-14 w-auto" />
            <div className="border-l border-slate-200 pl-3">
              <h1 className="text-base font-bold tracking-tight text-[#0B7BAE]">Master Card File Converter</h1>
              <p className="text-[11px] text-slate-500 font-medium">Master Card file to Excel</p>
            </div>
          </div>
          <button onClick={onHome} className="px-3 py-1.5 bg-white hover:bg-slate-50 text-xs font-semibold text-[#0B7BAE] rounded-lg border border-slate-200 cursor-pointer" id="btn-home">&larr; Home</button>
        </div>
      </header>

      <main className="flex-1 max-w-7xl mx-auto w-full px-6 py-8 space-y-6">
        <input ref={inputRef} type="file" className="hidden" accept=".dlt,.txt,.csv,.dat,.psv,.tsv,*/*"
          multiple onChange={e => { const f = Array.from<File>(e.target.files ?? []); if (f.length) handleFiles(f); e.target.value = ''; }} />

        <div
          onClick={() => inputRef.current?.click()}
          onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); const f = Array.from<File>(e.dataTransfer.files ?? []); if (f.length) handleFiles(f); }}
          className="border-2 border-dashed border-slate-300 hover:border-[#1CA7E0] bg-white rounded-2xl p-8 text-center cursor-pointer transition-colors"
          id="converter-dropzone">
          <Upload className="w-8 h-8 mx-auto text-slate-400 mb-2" />
          <p className="text-sm font-semibold text-slate-700">{t464Files.length + rejFiles.length > 0 ? 'Add more files' : fileName ? `Loaded: ${fileName}` : 'Upload Master Card file'}</p>
        </div>

        {(t464Files.length > 0 || rejFiles.length > 0) && (
          <div className="flex flex-wrap items-center gap-2">
            {[...t464Files.map(f => ({ ...f, k: 't' })), ...rejFiles.map(f => ({ ...f, k: 'r' }))].map(f => (
              <span key={f.k + f.name} className="inline-flex items-center gap-1.5 bg-white border border-slate-200 rounded-full pl-3 pr-2 py-1 text-[11px] font-mono text-slate-600">
                {f.name}
                <button onClick={() => (f.k === 't' ? setT464Files(p => p.filter(x => x.name !== f.name)) : setRejFiles(p => p.filter(x => x.name !== f.name)))} className="text-slate-400 hover:text-rose-600 cursor-pointer leading-none" aria-label="Remove file">&times;</button>
              </span>
            ))}
            <button onClick={() => { setT464Files([]); setRejFiles([]); setFileName(''); }} className="text-[11px] font-semibold text-slate-400 hover:text-rose-600 cursor-pointer">Clear all</button>
          </div>
        )}

        {error && (
          <div className="flex items-start gap-2 bg-rose-50 border border-rose-200 text-rose-800 text-sm rounded-xl p-4">
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {error}
          </div>
        )}

        {t464 && (
          <>
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
              <div><span className="text-slate-400 text-xs block">Report date</span><strong className="font-mono">{Array.from(new Set(t464.reportDates)).join(', ') || '-'}</strong></div>
              <div><span className="text-slate-400 text-xs block">FREC</span><strong className="font-mono">{t464.frec}</strong></div>
              <div><span className="text-slate-400 text-xs block">NREC</span><strong className="font-mono">{t464.nrec}</strong></div>
              <div><span className="text-slate-400 text-xs block">Total transactions</span><strong className="font-mono">{t464.records.length}</strong></div>
              <div><span className="text-slate-400 text-xs block">Settlement total</span><strong className="font-mono">{fmt(t464Total('Settlement Amount'))}</strong></div>
              <div><span className="text-slate-400 text-xs block">Presentment total</span><strong className="font-mono">{fmt(t464Total('Presentment Amount'))}</strong></div>
              <div><span className="text-slate-400 text-xs block">Processing errors</span><strong className={`font-mono ${t464.errors.length ? 'text-rose-600' : 'text-emerald-600'}`}>{t464.errors.length}</strong></div>
              <div className="ml-auto flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none">
                  <input type="checkbox" checked={mask} onChange={e => setMask(e.target.checked)} />
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Mask card numbers
                </label>
                <button onClick={downloadT464} className="px-3 py-1.5 bg-[#1CA7E0] hover:bg-[#1592C6] text-white text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer" id="btn-download-t464"><Download className="w-3.5 h-3.5" />Download Excel report</button>
              </div>
            </div>

            {t464.fileChecks.map(c => (
              <div key={c.file} className={`text-xs rounded-xl px-4 py-2 border ${c.ok === false ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-emerald-50 border-emerald-100 text-emerald-800'}`}>
                <strong>{c.file}</strong> · {c.ok === false ? `Record count mismatch: file trailer says ${c.trailerCount}, ${c.lines} lines read.` : `${c.lines} lines read`}
              </div>
            ))}

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="overflow-auto max-h-[60vh]">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="sticky top-0">
                    <tr className="bg-[#1F4E78] text-white">
                      {(OUTPUT_COLUMNS as readonly string[]).map(h => <th key={h} className="px-2.5 py-2 text-left font-bold whitespace-nowrap border-r border-white/20">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {t464.records.slice(t464Page * PAGE_SIZE, t464Page * PAGE_SIZE + PAGE_SIZE).map((r, ri) => (
                      <tr key={ri} className={ri % 2 ? 'bg-slate-50' : 'bg-white'}>
                        {(OUTPUT_COLUMNS as readonly string[]).map(c => {
                          const v = r[c];
                          const isAmt = ['Presentment Amount', 'Access Fees', 'Settlement Amount', 'Reimbursement Fee'].includes(c);
                          return <td key={c} className={`px-2.5 py-1.5 font-mono whitespace-nowrap border-r border-slate-100 ${isAmt ? 'text-right' : ''} ${isAmt && (v as number) < 0 ? 'text-rose-600' : ''}`}>{isAmt && typeof v === 'number' ? fmt(v) : v ?? ''}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between p-3 border-t border-slate-100 text-xs text-slate-500">
                <span>{t464.records.length.toLocaleString()} transaction(s)</span>
                <div className="flex items-center gap-2">
                  <button disabled={t464Page === 0} onClick={() => setT464Page(p => p - 1)} className="px-2.5 py-1 border border-slate-200 rounded-md disabled:opacity-40 cursor-pointer">Prev</button>
                  <span>Page {t464Page + 1} / {Math.max(1, Math.ceil(t464.records.length / PAGE_SIZE))}</span>
                  <button disabled={(t464Page + 1) * PAGE_SIZE >= t464.records.length} onClick={() => setT464Page(p => p + 1)} className="px-2.5 py-1 border border-slate-200 rounded-md disabled:opacity-40 cursor-pointer">Next</button>
                </div>
              </div>
            </div>

            {t464.errors.length > 0 && (
              <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 text-xs text-rose-800">
                <strong>{t464.errors.length} error(s)</strong>
                <ul className="mt-2 list-disc pl-5 space-y-0.5">
                  {t464.errors.slice(0, 10).map((e, i) => <li key={i}>{e.file}, line {e.line}: {e.error}</li>)}
                </ul>
              </div>
            )}
          </>
        )}

        {rej && (
          <>
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
              <div><span className="text-slate-400 text-xs block">Report</span><strong>Rejections</strong></div>
              <div><span className="text-slate-400 text-xs block">Rejected transactions</span><strong className="font-mono">{rej.records.length}</strong></div>
              <div><span className="text-slate-400 text-xs block">With error details</span><strong className="font-mono text-emerald-600">{rej.withErrors}</strong></div>
              <div><span className="text-slate-400 text-xs block">Without error details</span><strong className={`font-mono ${rej.withoutErrors ? 'text-rose-600' : ''}`}>{rej.withoutErrors}</strong></div>
              {rej.summary.filter(x => x.currency !== 'Grand Total' && x.count > 0).map(x => (
                <div key={x.currency}><span className="text-slate-400 text-xs block">Currency {x.currency}</span><strong className="font-mono">{x.count} / {fmt(x.total)}</strong></div>
              ))}
              <div className="ml-auto flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none">
                  <input type="checkbox" checked={mask} onChange={e => setMask(e.target.checked)} />
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Mask card numbers
                </label>
                <button onClick={downloadRej} className="px-3 py-1.5 bg-[#1CA7E0] hover:bg-[#1592C6] text-white text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer" id="btn-download-rej"><Download className="w-3.5 h-3.5" />Download Excel report</button>
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="overflow-auto max-h-[60vh]">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="sticky top-0">
                    <tr className="bg-[#1F4E78] text-white">
                      {(REJ_COLUMNS as readonly string[]).map(h => <th key={h} className="px-2.5 py-2 text-left font-bold whitespace-nowrap border-r border-white/20">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {rej.records.slice(0, 500).map((r, ri) => (
                      <tr key={ri} className={`align-top ${ri % 2 ? 'bg-slate-50' : 'bg-white'}`}>
                        {[r.fileId, r.date ? r.date.toISOString().slice(0, 10) : '', r.card, r.amount === null ? '' : fmt(r.amount), r.errorCode, r.errorDescription, r.rrn, r.approval, r.mid, r.merchant, r.currency].map((v, ci) => (
                          <td key={ci} className={`px-2.5 py-1.5 font-mono border-r border-slate-100 whitespace-pre-line ${ci === 5 ? 'min-w-[360px]' : 'whitespace-nowrap'} ${ci === 3 ? 'text-right' : ''}`}>{v}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="p-3 border-t border-slate-100 text-xs text-slate-500">{rej.records.length > 500 ? 'Showing first 500. The Excel file has all records.' : `${rej.records.length} record(s)`}</div>
            </div>
          </>
        )}

        {parsed && (
          <>
            <div className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-wrap items-center gap-x-8 gap-y-3 text-sm">
              <div><span className="text-slate-400 text-xs block">Total records</span><strong className="font-mono">{parsed.total.toLocaleString()}</strong></div>
              {parsed.order.map(t => (
                <div key={t}><span className="text-slate-400 text-xs block">{t}</span><strong className="font-mono">{parsed.groups[t].length.toLocaleString()}</strong></div>
              ))}
              {trailer && <div><span className="text-slate-400 text-xs block">Trailer says</span><strong className="font-mono">{trailer[trailer.length - 1]}</strong></div>}
              <div className="ml-auto flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 cursor-pointer select-none">
                  <input type="checkbox" checked={mask} onChange={e => setMask(e.target.checked)} />
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" /> Mask card numbers
                </label>
                <button onClick={exportXlsx} className="px-3 py-1.5 bg-[#1CA7E0] hover:bg-[#1592C6] text-white text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer"><Download className="w-3.5 h-3.5" />Excel (all sheets)</button>
                <button onClick={exportCsv} className="px-3 py-1.5 bg-white hover:bg-slate-50 border border-slate-200 text-[#0B7BAE] text-xs font-bold rounded-lg flex items-center gap-1.5 cursor-pointer"><Download className="w-3.5 h-3.5" />CSV ({active})</button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
              <div className="flex flex-wrap items-center gap-2 p-4 border-b border-slate-100">
                {parsed.order.map(t => (
                  <button key={t} onClick={() => { setActive(t); setPage(0); setQuery(''); }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${t === active ? 'bg-[#1CA7E0]/10 border-[#1CA7E0]/40 text-[#0B7BAE]' : 'bg-white border-slate-200 text-slate-500 hover:bg-slate-50'}`}>
                    {t} <span className="font-mono font-medium">({parsed.groups[t].length})</span>
                  </button>
                ))}
                <div className="ml-auto relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input value={query} onChange={e => { setQuery(e.target.value); setPage(0); }} placeholder="Search records..."
                    className="pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg focus:border-[#1CA7E0] focus:outline-hidden w-56" />
                </div>
              </div>
              <div className="overflow-auto max-h-[60vh]">
                <table className="w-full text-[11px] border-collapse">
                  <thead className="sticky top-0">
                    <tr className="bg-[#1CA7E0] text-white">
                      {header.map((h, i) => <th key={i} className="px-2.5 py-2 text-left font-bold whitespace-nowrap border-r border-white/20">{h}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((r, ri) => (
                      <tr key={ri} className={ri % 2 ? 'bg-slate-50' : 'bg-white'}>
                        <td className="px-2.5 py-1.5 text-slate-400 font-mono border-r border-slate-100">{page * PAGE_SIZE + ri + 1}</td>
                        {Array.from({ length: width }, (_, ci) => (
                          <td key={ci} className="px-2.5 py-1.5 font-mono whitespace-nowrap border-r border-slate-100">{view(r[ci] ?? '')}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="flex items-center justify-between p-3 border-t border-slate-100 text-xs text-slate-500">
                <span>{filtered.length.toLocaleString()} record(s){query && ' matching'}</span>
                <div className="flex items-center gap-2">
                  <button disabled={page === 0} onClick={() => setPage(p => p - 1)} className="px-2.5 py-1 border border-slate-200 rounded-md disabled:opacity-40 cursor-pointer">Prev</button>
                  <span>Page {page + 1} / {pageCount}</span>
                  <button disabled={page >= pageCount - 1} onClick={() => setPage(p => p + 1)} className="px-2.5 py-1 border border-slate-200 rounded-md disabled:opacity-40 cursor-pointer">Next</button>
                </div>
              </div>
            </div>
          </>
        )}

      </main>

      <footer className="bg-slate-900 border-t border-slate-800 py-6 text-center text-[11px] text-slate-400">
        <p>&copy; 2026 <strong className="text-slate-300">Dorji Lhendup Tenzin</strong> (EID 2892). All rights reserved.</p>
      </footer>
    </div>
  );
}
