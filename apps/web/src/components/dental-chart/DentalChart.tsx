'use client';
import React, { useState, useCallback } from 'react';
import { DentalChart as ChartType, Tooth, ToothCondition, ToothSurface, UPPER_RIGHT, UPPER_LEFT, LOWER_LEFT, LOWER_RIGHT, PRIMARY_UPPER_RIGHT, PRIMARY_UPPER_LEFT, PRIMARY_LOWER_LEFT, PRIMARY_LOWER_RIGHT, isPrimaryFdi } from './types';
import { ToothSVG } from './ToothSVG';
import { ToothModal } from './ToothModal';
import { ChartLegend } from './ChartLegend';
import { ehrApi } from '@/lib/api';

interface Props {
  patientId: string;
  chart: ChartType;
  onChartUpdated: (updated: ChartType) => void;
  readOnly?: boolean;
}

function toothByFdi(chart: ChartType, fdi: number): Tooth | undefined {
  return chart.teeth.find(t => t.fdiNumber === fdi);
}

export function DentalChart({ patientId, chart: initialChart, onChartUpdated, readOnly }: Props) {
  const [chart, setChart]             = useState<ChartType>(initialChart);
  const [selectedTooth, setSelected]  = useState<Tooth | null>(null);
  const [showPrimary, setShowPrimary] = useState(false);
  const hasPrimary = chart.teeth.some(t => isPrimaryFdi(t.fdiNumber));
  const primaryVisible = showPrimary || hasPrimary;

  const handleToothClick = useCallback((tooth: Tooth) => {
    if (!readOnly) setSelected(tooth);
  }, [readOnly]);

  const handleSave = useCallback(async (
    fdi: number,
    data: { condition: ToothCondition; affectedSurfaces: ToothSurface[]; notes?: string; reason: string },
  ) => {
    const updated = await ehrApi.updateTooth(patientId, fdi, data);
    // A primary tooth has no row until it is first charted (CH-1), so merge it in rather than only mapping existing rows.
    const merge = (teeth: Tooth[]) => teeth.some(t => t.fdiNumber === fdi) ? teeth.map(t => t.fdiNumber === fdi ? { ...t, ...updated } : t) : [...teeth, updated as Tooth];
    setChart(prev => ({ ...prev, teeth: merge(prev.teeth) }));
    onChartUpdated({ ...chart, teeth: merge(chart.teeth) });
  }, [patientId, chart, onChartUpdated]);

  // A permanent tooth always has a row. A primary tooth has none until first charted: show a slot that opens the editor for it.
  const emptySlot = (fdi: number) => (!readOnly && isPrimaryFdi(fdi)) ? (
    <button key={fdi} type="button" aria-label={`Chart primary tooth ${fdi}`}
      onClick={() => handleToothClick({ id: '', fdiNumber: fdi, condition: 'healthy', affectedSurfaces: [], notes: null, history: [] })}
      className="w-11 h-14 rounded bg-slate-50 border border-dashed border-slate-300 text-[10px] text-slate-400 hover:border-blue-400 hover:text-blue-600">{fdi}</button>
  ) : (
    <div key={fdi} className="w-11 h-14 rounded bg-slate-100 border border-dashed border-slate-200" />
  );

  const renderRow = (fdis: number[], label: string, flip = false) => (
    <div className="flex items-center gap-1">
      {flip ? (
        <>
          {fdis.map(fdi => {
            const tooth = toothByFdi(chart, fdi);
            return tooth ? (
              <ToothSVG key={fdi} tooth={tooth} onClick={handleToothClick} />
            ) : (
              emptySlot(fdi)
            );
          })}
          <span className="text-[10px] text-slate-400 w-6 text-right ml-1">{label}</span>
        </>
      ) : (
        <>
          <span className="text-[10px] text-slate-400 w-6 mr-1">{label}</span>
          {fdis.map(fdi => {
            const tooth = toothByFdi(chart, fdi);
            return tooth ? (
              <ToothSVG key={fdi} tooth={tooth} onClick={handleToothClick} />
            ) : (
              emptySlot(fdi)
            );
          })}
        </>
      )}
    </div>
  );

  if (!chart.teeth?.length) {
    return (
      <div role="status" className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
        This patient's dental chart has no teeth yet. Reload the page; if it stays empty, contact support.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Chart grid */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 overflow-x-auto">
        <div className="min-w-max space-y-1">
          {/* Upper jaw label */}
          <div className="flex justify-center mb-1">
            <span className="text-[10px] uppercase tracking-widest text-slate-400 font-semibold">Upper Jaw</span>
          </div>

          {/* Upper row: right (18→11) | left (21→28) */}
          <div className="flex items-center justify-center gap-3">
            {renderRow(UPPER_RIGHT, 'R')}
            <div className="w-px h-14 bg-slate-200 mx-1" />
            {renderRow(UPPER_LEFT, 'L', true)}
          </div>

          {/* Midline */}
          <div className="flex items-center justify-center gap-3 my-2">
            <div className="h-px flex-1 bg-slate-200" />
            <span className="text-[10px] text-slate-400 px-2">Midline</span>
            <div className="h-px flex-1 bg-slate-200" />
          </div>

          {/* Lower row: left (31→38) | right (48→41) */}
          <div className="flex items-center justify-center gap-3">
            {renderRow(LOWER_LEFT, 'L')}
            <div className="w-px h-14 bg-slate-200 mx-1" />
            {renderRow(LOWER_RIGHT, 'R', true)}
          </div>

          {/* Lower jaw label */}
          <div className="flex justify-center mt-1">
            <span className="text-[10px] uppercase tracking-widest text-slate-400 font-semibold">Lower Jaw</span>
          </div>
        </div>
      </div>

      {/* Primary (deciduous) teeth: shown when any is charted, or on request (mixed dentition) */}
      {primaryVisible ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 overflow-x-auto" aria-label="Primary teeth">
          <div className="min-w-max space-y-1">
            <div className="flex justify-center mb-1">
              <span className="text-[10px] uppercase tracking-widest text-slate-400 font-semibold">Primary teeth</span>
            </div>
            <div className="flex items-center justify-center gap-3">
              {renderRow(PRIMARY_UPPER_RIGHT, 'R')}
              <div className="w-px h-14 bg-slate-200 mx-1" />
              {renderRow(PRIMARY_UPPER_LEFT, 'L', true)}
            </div>
            <div className="flex items-center justify-center gap-3 mt-2">
              {renderRow(PRIMARY_LOWER_LEFT, 'L')}
              <div className="w-px h-14 bg-slate-200 mx-1" />
              {renderRow(PRIMARY_LOWER_RIGHT, 'R', true)}
            </div>
          </div>
        </div>
      ) : !readOnly ? (
        <button type="button" onClick={() => setShowPrimary(true)} className="text-sm text-blue-600 hover:underline">Show primary teeth (mixed dentition)</button>
      ) : null}

      {/* Legend */}
      <ChartLegend />

      {/* Modal */}
      <ToothModal
        tooth={selectedTooth}
        onClose={() => setSelected(null)}
        onSave={handleSave}
      />
    </div>
  );
}
