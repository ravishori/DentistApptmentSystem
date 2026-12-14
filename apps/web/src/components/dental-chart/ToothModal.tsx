'use client';
import React, { useState, useEffect } from 'react';
import { Tooth, ToothCondition, ToothSurface, CONDITION_LABELS, CONDITION_COLORS } from './types';
import { describeApiError } from '@/lib/api-error';
import { LIMITS, validateTooth } from '@/lib/ehr';

interface Props {
  tooth: Tooth | null;
  onClose: () => void;
  onSave: (fdi: number, data: { condition: ToothCondition; affectedSurfaces: ToothSurface[]; notes?: string; reason: string }) => Promise<void>;
}

const ALL_CONDITIONS: ToothCondition[] = [
  'healthy','decayed','filled','missing','crown','implant',
  'root_canal','bridge','fractured','extracted','unerupted','impacted','watch','veneer',
];

const ALL_SURFACES: ToothSurface[] = ['mesial','distal','buccal','lingual','occlusal','incisal'];

export function ToothModal({ tooth, onClose, onSave }: Props) {
  const [condition, setCondition]   = useState<ToothCondition>('healthy');
  const [surfaces, setSurfaces]     = useState<ToothSurface[]>([]);
  const [notes, setNotes]           = useState('');
  const [reason, setReason]         = useState('');
  const [saving, setSaving]         = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = React.useRef(false);

  useEffect(() => {
    if (tooth) {
      setCondition(tooth.condition);
      setSurfaces(tooth.affectedSurfaces ?? []);
      setNotes(tooth.notes ?? '');
      setReason('');
      setError(null);
    }
  }, [tooth]);

  if (!tooth) return null;

  const toggleSurface = (s: ToothSurface) =>
    setSurfaces(prev => prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s]);

  const noteErrors = validateTooth({ notes, reason });

  const handleSave = async () => {
    if (inFlight.current) return;                                  // double-click protection
    setError(null);
    if (noteErrors.notes || noteErrors.reason) { setError((noteErrors.notes ?? noteErrors.reason) as string); return; }
    inFlight.current = true; setSaving(true);
    try {
      await onSave(tooth.fdiNumber, { condition, affectedSurfaces: surfaces, notes: notes || undefined, reason: reason.trim() });
      onClose();
    } catch (e) {
      setError(describeApiError(e, 'Could not save the tooth'));     // stays open with the form intact
    } finally {
      inFlight.current = false; setSaving(false);
    }
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={`Tooth ${tooth.fdiNumber}`} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md mx-4 overflow-hidden flex flex-col max-h-[calc(100dvh-2rem)]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 shrink-0">
          <div>
            <h3 className="font-semibold text-slate-800">Tooth {tooth.fdiNumber}</h3>
            <p className="text-xs text-slate-500 mt-0.5">Update condition and notes</p>
          </div>
          <button
            onClick={onClose}
            className="text-slate-400 hover:text-slate-600 text-xl leading-none"
          >×</button>
        </div>

        <div className="px-6 py-4 space-y-5 overflow-y-auto min-h-0 flex-1">
          {/* Condition */}
          <div>
            <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2 block">
              Condition
            </label>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {ALL_CONDITIONS.map(c => (
                <button
                  key={c}
                  onClick={() => setCondition(c)}
                  className={`flex flex-col items-center gap-1 p-2 rounded-lg border text-xs transition-all ${
                    condition === c
                      ? 'border-blue-500 bg-blue-50 text-blue-700 font-semibold shadow-sm'
                      : 'border-slate-200 text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <span
                    className="w-4 h-4 rounded-sm border"
                    style={{ backgroundColor: CONDITION_COLORS[c], borderColor: '#94a3b8' }}
                  />
                  {CONDITION_LABELS[c]}
                </button>
              ))}
            </div>
          </div>

          {/* Affected surfaces */}
          <div>
            <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2 block">
              Affected Surfaces
            </label>
            <div className="flex flex-wrap gap-2">
              {ALL_SURFACES.map(s => (
                <button
                  key={s}
                  onClick={() => toggleSurface(s)}
                  className={`px-3 py-1 rounded-full border text-xs font-medium transition-all capitalize ${
                    surfaces.includes(s)
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'border-slate-300 text-slate-600 hover:border-blue-400'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          {/* Notes */}
          <div>
            <label className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 block">
              Clinical Notes
            </label>
            <textarea
              value={notes}
              onChange={e => setNotes(e.target.value)}
              rows={2}
              maxLength={LIMITS.toothNotes}
              placeholder="Optional notes…"
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700 resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {/* Reason (CH-1A: every amendment states why) */}
          <div>
            <label htmlFor={`tooth-reason-${tooth.fdiNumber}`} className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 block">
              Reason for change <span className="text-red-600">*</span>
            </label>
            <textarea
              id={`tooth-reason-${tooth.fdiNumber}`}
              value={reason}
              onChange={e => setReason(e.target.value)}
              rows={2}
              maxLength={LIMITS.amendmentReasonMax}
              required
              aria-required="true"
              placeholder="Why is this tooth record being changed?"
              className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700 resize-none focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>

        {error && <p role="alert" className="mx-6 mb-3 shrink-0 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <div className="flex justify-end gap-3 px-6 py-4 bg-slate-50 border-t border-slate-100 shrink-0">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm text-slate-600 rounded-lg border border-slate-200 hover:bg-slate-100"
          >
            Cancel
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="px-5 py-2 text-sm text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-60 font-medium"
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}
