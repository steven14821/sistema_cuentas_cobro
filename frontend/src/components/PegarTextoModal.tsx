import React, { useMemo, useState } from 'react';
import { FileText, Sparkles, X } from 'lucide-react';
import type { TipoServicioApi } from '../services/technicianApi';

interface PegarTextoModalProps {
  open: boolean;
  onClose: () => void;
  tipos: TipoServicioApi[];
  onCreateOrder: (payload: {
    numero_orden: string;
    tipo_servicio_id: string;
    descripcion_especifica: string;
    fotos: string[];
  }) => Promise<unknown>;
  onDone: () => Promise<unknown>;
}

interface ParsedOrder {
  numero_orden: string;
  tipo_servicio_id: string;
  tipo_nombre: string;
  descripcion_especifica: string;
}

const STOP_WORDS = new Set([
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas', 'de', 'del', 'al', 'a', 'ante',
  'con', 'contra', 'desde', 'en', 'entre', 'hacia', 'hasta', 'para', 'por', 'segun', 'sin',
  'sobre', 'tras', 'y', 'o', 'u', 'e', 'ni', 'que', 'cual', 'quien', 'como', 'donde',
  'cuando', 'se', 'le', 'les', 'lo', 'su', 'sus', 'mi', 'mis', 'tu', 'tus', 'nos', 'me',
  'te', 'este', 'esta', 'estos', 'estas', 'ese', 'esa', 'esos', 'esas', 'aquel', 'aquella',
  'hola', 'buenos', 'buenas', 'dias', 'tardes', 'noches', 'gracias', 'favor', 'porfavor',
  'cliente', 'senor', 'senora', 'sr', 'sra', 'don', 'dona', 'tecnico', 'orden', 'ordenes',
  'numero', 'nro', 'num', 'ot', 'os', 'id', 'tel', 'telefono', 'cel', 'celular', 'whatsapp',
  'dir', 'direccion', 'barrio', 'ciudad', 'municipio', 'bucaramanga', 'cucuta', 'floridablanca',
  'giron', 'piedecuesta', 'fecha', 'hora', 'hoy', 'ayer', 'manana', 'fue', 'era', 'son',
  'esta', 'estan', 'estuvo', 'hacer', 'hizo', 'realizar', 'realizo', 'tiene', 'tenia', 'hay',
  'habia', 'muy', 'mas', 'menos', 'pero', 'porque', 'ya', 'no', 'si', 'tambien', 'solo',
]);

function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function extractKeywords(rawSegment: string, orderDigits: string): string {
  // Quitar el número de orden, prefijos BUC-/CUC-, teléfonos largos, fechas y horas
  let cleaned = rawSegment
    .replace(new RegExp(`(?:T-)?(?:BUC-|CUC-)?${orderDigits}`, 'gi'), ' ')
    .replace(/\b\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?:\s*[ap]m)?\b/gi, ' ')
    .replace(/\b3\d{9}\b/g, ' ') // celulares Colombia
    .replace(/[^\p{L}\p{N}\s]/gu, ' ');

  const tokens = cleaned
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => {
      if (!t || t.length < 2) return false;
      const norm = normalizeText(t);
      if (STOP_WORDS.has(norm)) return false;
      if (/^\d{5,}$/.test(norm)) return false;
      return true;
    });

  // Deduplicar conservando orden
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const token of tokens) {
    const norm = normalizeText(token);
    if (!seen.has(norm)) {
      seen.add(norm);
      unique.push(token);
    }
  }

  const result = unique.slice(0, 8).join(' ').trim();
  if (!result) return 'Servicio técnico';
  return result.charAt(0).toUpperCase() + result.slice(1);
}

function matchTipoServicio(segment: string, tipos: TipoServicioApi[]): TipoServicioApi | undefined {
  const activos = tipos.filter(
    (t) => t.activo !== false && !normalizeText(t.nombre).startsWith('traslado'),
  );
  if (activos.length === 0) return tipos[0];

  const normSeg = normalizeText(segment);
  const marcas = ['samsung', 'hisense', 'hyundai', 'tcl', 'zurich'];
  const detectedBrand = marcas.find((m) => normSeg.includes(m));

  const candidates = detectedBrand
    ? activos.filter((t) => normalizeText(t.nombre).startsWith(`${detectedBrand}:`))
    : activos;
  const pool = candidates.length > 0 ? candidates : activos;

  const segWords = new Set(
    normSeg.split(/\s+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
  );

  let best = pool[0];
  let bestScore = -1;

  for (const tipo of pool) {
    const tipoNorm = normalizeText(tipo.nombre);
    const tipoWords = tipoNorm.split(/[\s:]+/).filter((w) => w.length >= 3);
    let score = 0;
    for (const w of tipoWords) {
      if (segWords.has(w) || normSeg.includes(w)) {
        score += 2;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = tipo;
    }
  }

  return best;
}

function parseOrdersFromText(text: string, tipos: TipoServicioApi[]): ParsedOrder[] {
  if (!text.trim()) return [];

  // Buscar todos los posibles números de orden (5 a 12 dígitos, opcionalmente con BUC-/CUC-)
  const orderRegex = /(?:^|[\s#:\-])(?:BUC-|CUC-)?(\d{5,12})(?=\b)/gi;
  const matches: Array<{ digits: string; index: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = orderRegex.exec(text)) !== null) {
    const digits = m[1];
    // Evitar confundir celulares colombianos (10 dígitos empezando por 3) si hay otros números, salvo que sea el único
    if (/^3\d{9}$/.test(digits)) continue;
    matches.push({ digits, index: m.index });
  }

  if (matches.length === 0) return [];

  const parsed: ParsedOrder[] = [];
  const seenOrders = new Set<string>();

  for (let i = 0; i < matches.length; i++) {
    const current = matches[i];
    if (seenOrders.has(current.digits)) continue;
    seenOrders.add(current.digits);

    const start = current.index;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const segment = text.slice(start, end).trim();

    const tipo = matchTipoServicio(segment, tipos);
    if (!tipo) continue;

    parsed.push({
      numero_orden: current.digits,
      tipo_servicio_id: tipo.id,
      tipo_nombre: tipo.nombre,
      descripcion_especifica: extractKeywords(segment, current.digits),
    });
  }

  return parsed;
}

export const PegarTextoModal: React.FC<PegarTextoModalProps> = ({
  open,
  onClose,
  tipos,
  onCreateOrder,
  onDone,
}) => {
  const [rawText, setRawText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedOrders = useMemo(() => parseOrdersFromText(rawText, tipos), [rawText, tipos]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedOrders.length === 0) return;

    setSaving(true);
    setError(null);
    let created = 0;
    const errors: string[] = [];

    for (const order of parsedOrders) {
      try {
        await onCreateOrder({
          numero_orden: order.numero_orden,
          tipo_servicio_id: order.tipo_servicio_id,
          descripcion_especifica: order.descripcion_especifica,
          fotos: [],
        });
        created++;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error al crear';
        errors.push(`Orden ${order.numero_orden}: ${msg}`);
      }
    }

    if (created > 0) {
      await onDone();
    }

    setSaving(false);

    if (errors.length > 0) {
      setError(`Se crearon ${created} orden(es). Errores: ${errors.join(' · ')}`);
    } else {
      setRawText('');
      onClose();
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        backgroundColor: 'rgba(15, 23, 42, 0.55)',
        backdropFilter: 'blur(3px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        zIndex: 1000,
        padding: '16px',
      }}
      onClick={onClose}
    >
      <div
        style={{
          background: 'var(--surface, #fff)',
          borderRadius: '16px',
          border: '1px solid var(--border, #e2e8f0)',
          width: '100%',
          maxWidth: '580px',
          maxHeight: '90vh',
          overflowY: 'auto',
          padding: '22px',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.15)',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <FileText size={18} style={{ color: 'var(--blue-solid, #2563eb)' }} />
            <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: 'var(--ink, #0f172a)' }}>
              Agregar órdenes desde texto
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            aria-label="Cerrar"
            style={{
              background: 'transparent',
              border: 'none',
              cursor: 'pointer',
              color: 'var(--text-secondary, #64748b)',
              padding: '4px',
              display: 'flex',
            }}
          >
            <X size={18} />
          </button>
        </div>

        <p style={{ margin: '0 0 14px 0', fontSize: '13px', color: 'var(--text-secondary, #64748b)' }}>
          Pega el texto con tus órdenes. Se detectarán los números de orden y se extraerán solo las palabras clave de lo que pasó. Luego podrás editarlas para ajustar o agregar traslado.
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <textarea
            rows={6}
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            disabled={saving}
            placeholder={'Ejemplo:\n41728391 Samsung cambio de panel TV 55\n41728402 Hisense instalacion lavadora'}
            autoFocus
            style={{
              width: '100%',
              padding: '10px 12px',
              borderRadius: '10px',
              border: '1px solid var(--border-strong, #cbd5e1)',
              background: 'var(--surface, #fff)',
              color: 'var(--ink, #0f172a)',
              fontSize: '13px',
              fontFamily: 'inherit',
              resize: 'vertical',
              outline: 'none',
            }}
          />

          {parsedOrders.length > 0 && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: '10px',
                background: 'var(--surface-sunken, rgba(37, 99, 235, 0.05))',
                border: '1px solid var(--border, #e2e8f0)',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: 'var(--blue-solid, #2563eb)' }}>
                <Sparkles size={14} />
                <span>{parsedOrders.length} orden(es) detectada(s):</span>
              </div>
              <ul style={{ margin: 0, paddingLeft: '18px', fontSize: '12px', color: 'var(--ink, #0f172a)', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                {parsedOrders.map((o) => (
                  <li key={o.numero_orden}>
                    <strong>{o.numero_orden}</strong> · {o.descripcion_especifica}{' '}
                    <span style={{ color: 'var(--text-secondary, #64748b)' }}>({o.tipo_nombre})</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {error && (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: '8px',
                background: 'var(--danger-bg, rgba(239, 68, 68, 0.1))',
                color: 'var(--danger-text, #dc2626)',
                fontSize: '12px',
              }}
            >
              {error}
            </div>
          )}

          <div style={{ display: 'flex', gap: '10px' }}>
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              style={{
                flex: 1,
                padding: '10px',
                borderRadius: '10px',
                border: '1px solid var(--border, #e2e8f0)',
                background: 'var(--surface, #fff)',
                color: 'var(--ink, #0f172a)',
                fontWeight: 600,
                cursor: 'pointer',
                fontSize: '13px',
              }}
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving || parsedOrders.length === 0}
              style={{
                flex: 1,
                padding: '10px',
                borderRadius: '10px',
                border: 'none',
                background: 'var(--blue-solid, #2563eb)',
                color: '#fff',
                fontWeight: 600,
                cursor: saving || parsedOrders.length === 0 ? 'not-allowed' : 'pointer',
                opacity: saving || parsedOrders.length === 0 ? 0.6 : 1,
                fontSize: '13px',
              }}
            >
              {saving ? 'Creando órdenes…' : `Crear ${parsedOrders.length || ''} orden(es)`}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
