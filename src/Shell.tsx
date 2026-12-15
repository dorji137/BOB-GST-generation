import React, { useState } from 'react';
import { Calculator, FileSearch, ArrowRight } from 'lucide-react';
import bobLogo from './assets/bob-logo.png';
import App from './App';
import CardFileConverter from './components/CardFileConverter';

type Page = 'home' | 'gst' | 'converter';

export default function Shell() {
  const [page, setPage] = useState<Page>('home');

  if (page === 'gst') return <App onHome={() => setPage('home')} />;
  if (page === 'converter') return <CardFileConverter onHome={() => setPage('home')} />;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans antialiased text-slate-800" id="home-page">
      <header className="bg-white border-b border-slate-200 shadow-xs">
        <div className="max-w-5xl mx-auto px-6 py-3.5 flex items-center gap-3">
          <img src={bobLogo} alt="Bank of Bhutan" className="h-14 w-auto" />
          <div className="border-l border-slate-200 pl-3">
            <h1 className="text-base font-bold tracking-tight text-[#0B7BAE]">Digital Banking Services</h1>
            <p className="text-[11px] text-slate-500 font-medium">Acquiring Operations Toolkit</p>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-5xl mx-auto w-full px-6 py-14">
        <h2 className="text-2xl font-bold text-slate-900 tracking-tight">What would you like to do?</h2>
        <p className="text-sm text-slate-500 mt-1">Choose a tool to get started.</p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mt-8">
          <button onClick={() => setPage('gst')} id="home-card-gst"
            className="text-left bg-white border border-slate-200 hover:border-[#1CA7E0] hover:shadow-md rounded-2xl p-6 transition-all cursor-pointer group">
            <div className="w-12 h-12 rounded-xl bg-[#1CA7E0]/10 text-[#0B7BAE] flex items-center justify-center mb-4">
              <Calculator className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">GST Calculation</h3>
            <p className="text-sm text-slate-500 mt-1">Upload merchant transactions, calculate MDR and GST, and generate GST deduction certificates as PDF.</p>
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0B7BAE] mt-4">Open <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" /></span>
          </button>

          <button onClick={() => setPage('converter')} id="home-card-converter"
            className="text-left bg-white border border-slate-200 hover:border-[#1CA7E0] hover:shadow-md rounded-2xl p-6 transition-all cursor-pointer group">
            <div className="w-12 h-12 rounded-xl bg-[#1CA7E0]/10 text-[#0B7BAE] flex items-center justify-center mb-4">
              <FileSearch className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Master Card File Converter</h3>
            <p className="text-sm text-slate-500 mt-1">Upload a Master Card file and convert it into a readable table. Search it, then export to Excel or CSV.</p>
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#0B7BAE] mt-4">Open <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" /></span>
          </button>
        </div>
      </main>

      <footer className="bg-slate-900 border-t border-slate-800 py-6 text-center text-[11px] text-slate-400">
        <p>&copy; 2026 <strong className="text-slate-300">Dorji Lhendup Tenzin</strong> (EID 2892). All rights reserved.</p>
      </footer>
    </div>
  );
}
