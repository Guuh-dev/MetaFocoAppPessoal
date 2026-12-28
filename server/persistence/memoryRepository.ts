import { Pool } from 'pg';
import type { PgPoolLike } from '../mcp/pgBackend';
import type { OrionMemorySnapshot } from '../../server/orion/types';
import type { OrionMemoryCategory, OrionMemoryLayer } from '../../server/orion/types';

// Memory record structure with provenance, confidence, validity
export interface PersistentMemoryRecord {
  id: string;
  content: string;
  category: OrionMemoryCategory;
  layer: OrionMemoryLayer;
  confidence: number; // 0.0 - 1.0, how confident we are in this memory
  validity: 'valid' | 'expired' | 'contradicted' | 'retracted';
  provenance: {
    source: 'user' | 'system' | 'inference';
    triggeredBy?: string; // tool name or agent that created this
    triggeredAt: string; // ISO timestamp
    context?: string; // what context prompted this memory
  };
  temporal: {
    createdAt: string; // ISO timestamp
    lastAccessedAt: string; // ISO timestamp
    expiresAt?: string; // ISO timestamp, undefined = never expires
    accessCount: number; // how many times accessed
    relevanceScore: number; // temporal relevance decay
  };
  contradictionId?: string; // if this memory contradicts another, links to the original
  correctedFrom?: string; // if this memory was corrected, links to the original ID
  deletionProtection?: 'none' | 'pinned' | 'retention_policy';
}

// Memory layer classification
export function classifyMemoryLayer(content: string, category?: OrionMemoryCategory): OrionMemoryLayer {
  const norm = (content || '').toLowerCase();

  // Semantic: technical knowledge, stack, tools, permanent preferences
  if (
    /\b(stack|technology|framework|language|tool|API|debug|error|config)\b/.test(norm) ||
    category === 'estudo' ||
    /\b(princ\\|fundamental|base|essencial)\b/.test(norm)
  ) {
    return 'semantic';
  }

  // Episodic: recent events, recent conversations, recent actions
  if (
    /\b(ontem|hoje|agora|recentemente|ultimo|neste|mês|semana)\b/.test(norm) ||
    /\b(conversa|discussão|interação|troca|comentou|respondeu)\b/.test(norm)
  ) {
    return 'episodic';
  }

  // Procedural: rules, preferences, routines, constraints
  if (
    /\b(rotina|preferênc|hábito|regra|proibido|sempre|nunca|acordo|dorme)\b/.test(norm) ||
    category === 'restricao' ||
    category === 'objetivo'
  ) {
    return 'procedural';
  }

  return 'semantic'; // default
}

// Normalize memory key for deduplication
export function normalizeMemoryKey(content: string): string {
  return String(content || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .substring(0, 200);
}

// Create a new memory record with default values
export function createMemoryRecord(
  content: string,
  category: OrionMemoryCategory,
  layer?: OrionMemoryLayer,
  options?: {
    provenanceSource?: 'user' | 'system' | 'inference';
    provenanceTriggeredBy?: string;
    initialConfidence?: number;
  }
): PersistentMemoryRecord {
  const now = new Date().toISOString();
  const key = normalizeMemoryKey(content);

  return {
    id: `mem_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
    content,
    category,
    layer: layer ?? classifyMemoryLayer(content, category),
    confidence: options?.initialConfidence ?? 0.8,
    validity: 'valid',
    provenance: {
      source: options?.provenanceSource ?? 'user',
      triggeredBy: options?.provenanceTriggeredBy,
      triggeredAt: now,
    },
    temporal: {
      createdAt: now,
      lastAccessedAt: now,
      accessCount: 0,
      relevanceScore: 1.0,
    },
    contradictionId: undefined,
    correctedFrom: undefined,
    deletionProtection: 'none',
  };
}

// Memory Repository for PostgreSQL-backed persistence
function mapMemoryRow(row: Record<string, unknown>): PersistentMemoryRecord {
  return {
    id: String(row.id ?? ''),
    content: String(row.content ?? ''),
    category: row.category as OrionMemoryCategory,
    layer: row.layer as OrionMemoryLayer,
    confidence: parseFloat(String(row.confidence ?? '0')),
    validity: row.validity as 'valid' | 'expired' | 'contradicted' | 'retracted',
    provenance: {
      source: row.provenance_source as 'user' | 'system' | 'inference',
      triggeredBy: row.provenance_triggered_by ? String(row.provenance_triggered_by) : undefined,
      triggeredAt: String(row.provenance_triggered_at ?? ''),
      context: row.provenance_context ? String(row.provenance_context) : undefined,
    },
    temporal: {
      createdAt: String(row.temporal_created_at ?? ''),
      lastAccessedAt: String(row.temporal_last_accessed_at ?? ''),
      expiresAt: row.temporal_expires_at ? String(row.temporal_expires_at) : undefined,
      accessCount: parseInt(String(row.temporal_access_count ?? '0'), 10),
      relevanceScore: parseFloat(String(row.temporal_relevance_score ?? '0')),
    },
    contradictionId: row.contradiction_id ? String(row.contradiction_id) : undefined,
    correctedFrom: row.corrected_from ? String(row.corrected_from) : undefined,
    deletionProtection: row.deletion_protection as 'none' | 'pinned' | 'retention_policy',
  };
}

export interface MemoryListFilters {
  category?: OrionMemoryCategory;
  layer?: OrionMemoryLayer;
  validity?: 'valid' | 'expired' | 'contradicted' | 'retracted';
  minConfidence?: number;
  maxAgeDays?: number;
  limit?: number;
}

export class MemoryRepository {
  private pool: PgPoolLike;

  constructor(pool: PgPoolLike) {
    this.pool = pool;
  }

  async initialize(): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS memories (
          id TEXT PRIMARY KEY,
          content TEXT NOT NULL,
          category TEXT NOT NULL,
          layer TEXT NOT NULL,
          confidence NUMERIC(3,2) NOT NULL DEFAULT 0.80,
          validity TEXT NOT NULL DEFAULT 'valid',
          provenance_source TEXT NOT NULL DEFAULT 'user',
          provenance_triggered_by TEXT,
          provenance_triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          provenance_context TEXT,
          temporal_created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          temporal_last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          temporal_expires_at TIMESTAMPTZ,
          temporal_access_count INTEGER NOT NULL DEFAULT 0,
          temporal_relevance_score NUMERIC(3,2) NOT NULL DEFAULT 1.00,
          contradiction_id TEXT,
          corrected_from TEXT,
          deletion_protection TEXT NOT NULL DEFAULT 'none',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_memories_category ON memories (category);
        CREATE INDEX IF NOT EXISTS idx_memories_validity ON memories (validity);
        CREATE INDEX IF NOT EXISTS idx_memories_layer ON memories (layer);
        CREATE INDEX IF NOT EXISTS idx_memories_contradiction ON memories (contradiction_id);
        CREATE INDEX IF NOT EXISTS idx_memories_deletion_protection ON memories (deletion_protection);
      `);
    } finally {
      client.release();
    }
  }

  async saveMemory(memory: PersistentMemoryRecord): Promise<PersistentMemoryRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Check for duplicates before inserting
      const existing = await client.query(
        `SELECT id FROM memories WHERE content = $1 AND category = $2 AND deletion_protection != 'retracted'`,
        [memory.content, memory.category]
      );

      if (existing.rows.length > 0) {
        // Update existing memory - increment access count, update relevance
        const existingId = existing.rows[0].id;
        await client.query(
          `UPDATE memories SET
             temporal_last_accessed_at = NOW(),
             temporal_access_count = temporal_access_count + 1,
             temporal_relevance_score = least(1.00, temporal_relevance_score + 0.10),
             contradiction_id = COALESCE($2::text, contradiction_id),
             corrected_from = COALESCE($3::text, corrected_from),
             deletion_protection = CASE WHEN $4::text = 'pinned' THEN 'pinned' ELSE deletion_protection END,
             confidence = greatest(0.01, least(1.00, confidence + 0.05)),
             validity = 'valid'
           WHERE id = $1`,
          [existingId, memory.contradictionId, memory.correctedFrom, memory.deletionProtection]
        );
        await client.query('COMMIT');

        // Return the updated record by reading it back
        const updated = await this.getMemoryById(String(existingId));
        return updated ?? memory;
      }

      // Insert new memory
      await client.query(
        `INSERT INTO memories (
          id, content, category, layer, confidence, validity,
          provenance_source, provenance_triggered_by, provenance_triggered_at, provenance_context,
          temporal_created_at, temporal_last_accessed_at, temporal_expires_at,
          temporal_access_count, temporal_relevance_score,
          contradiction_id, corrected_from, deletion_protection, created_at
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10,
          $11, $12, $13, $14, $15, $16, $17, $18, NOW()
        )`,
        [
          memory.id,
          memory.content,
          memory.category,
          memory.layer,
          memory.confidence,
          memory.validity,
          memory.provenance.source,
          memory.provenance.triggeredBy,
          memory.provenance.triggeredAt,
          memory.provenance.context,
          memory.temporal.createdAt,
          memory.temporal.lastAccessedAt,
          memory.temporal.expiresAt,
          memory.temporal.accessCount,
          memory.temporal.relevanceScore,
          memory.contradictionId,
          memory.correctedFrom,
          memory.deletionProtection,
        ]
      );

      await client.query('COMMIT');
      return memory;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async getMemoryById(memoryId: string): Promise<PersistentMemoryRecord | null> {
    const client = await this.pool.connect();
    try {
      const result = await client.query(
        `SELECT * FROM memories WHERE id = $1 AND validity != 'retracted'`,
        [memoryId]
      );
      if (result.rows.length === 0) return null;

      const row = result.rows[0] as Record<string, unknown>;
      return mapMemoryRow(row);
    } finally {
      client.release();
    }
  }

  async listMemories(
    filters?: MemoryListFilters,
    limit?: number
  ): Promise<PersistentMemoryRecord[]> {
    const client = await this.pool.connect();
    try {
      const conditions: Array<string> = [filters?.validity === 'retracted' ? "validity = 'retracted'" : "validity != 'retracted'"];
      const values: Array<unknown> = [];
      let paramIdx = 1;

      if (filters?.category) {
        conditions.push(`category = $${paramIdx}`);
        values.push(filters.category);
        paramIdx++;
      }
      if (filters?.layer) {
        conditions.push(`layer = $${paramIdx}`);
        values.push(filters.layer);
        paramIdx++;
      }
      if (filters?.validity) {
        conditions.push(`validity = $${paramIdx}`);
        values.push(filters.validity);
        paramIdx++;
      }
      if (filters?.minConfidence !== undefined) {
        conditions.push(`confidence >= $${paramIdx}`);
        values.push(filters.minConfidence);
        paramIdx++;
      }
      if (filters?.maxAgeDays !== undefined) {
        const cutoff = new Date(Date.now() - filters.maxAgeDays * 24 * 60 * 60 * 1000).toISOString();
        conditions.push(`temporal_created_at >= $${paramIdx}`);
        values.push(cutoff);
        paramIdx++;
      }

      const effectiveLimit = limit ?? filters?.limit;
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const limitClause = effectiveLimit !== undefined ? `LIMIT $${paramIdx}` : '';
      if (effectiveLimit !== undefined) values.push(Math.max(1, Math.min(1000, Math.trunc(effectiveLimit))));

      const result = await client.query(
        `SELECT * FROM memories ${whereClause} ORDER BY temporal_relevance_score DESC, temporal_created_at DESC ${limitClause}`,
        values
      );

      return result.rows.map((row) => mapMemoryRow(row as Record<string, unknown>));
    } finally {
      client.release();
    }
  }

  async updateMemoryConfidence(
    memoryId: string,
    newConfidence: number
  ): Promise<PersistentMemoryRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Update confidence
      await client.query(
        `UPDATE memories SET confidence = greatest(0.01, least(1.00, $1)) WHERE id = $2`,
        [newConfidence, memoryId]
      );

      // Also update last accessed time
      await client.query(
        `UPDATE memories SET temporal_last_accessed_at = NOW(), temporal_access_count = temporal_access_count + 1, temporal_relevance_score = least(1.00, temporal_relevance_score + 0.10) WHERE id = $1`,
        [memoryId]
      );

      await client.query('COMMIT');

      return this.getMemoryById(memoryId);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async invalidateMemory(
    memoryId: string,
    reason: 'expired' | 'contradicted' | 'retracted' = 'expired'
  ): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query(
        `UPDATE memories SET validity = $1, contradiction_id = NULL, corrected_from = NULL WHERE id = $2`,
        [reason, memoryId]
      );
      return true;
    } finally {
      client.release();
    }
  }

  async deleteMemory(
    memoryId: string,
    options?: { permanent?: boolean }
  ): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      if (options?.permanent) {
        await client.query(`DELETE FROM memories WHERE id = $1`, [memoryId]);
      } else {
        await client.query(
          `UPDATE memories SET validity = 'retracted', deletion_protection = 'retracted' WHERE id = $1`,
          [memoryId]
        );
      }
      return true;
    } finally {
      client.release();
    }
  }

  async detectAndResolveContradictions(
    newMemory: PersistentMemoryRecord,
    existingMemories: PersistentMemoryRecord[]
  ): Promise<{
    resolved: PersistentMemoryRecord[];
    contradictions: Array<{ memoryId: string; conflictType: string; resolution: 'supersede' | 'balance' | 'discard_new' }>;
  }> {
    const contradictions: Array<{
      memoryId: string;
      conflictType: string;
      resolution: 'supersede' | 'balance' | 'discard_new';
    }> = [];

    const resolved: PersistentMemoryRecord[] = [];

    for (const existing of existingMemories) {
      // Check for temporal contradictions (same category, conflicting content about time/preference)
      const conflict = this.checkContradiction(newMemory, existing);
      if (conflict) {
        contradictions.push({
          memoryId: existing.id,
          conflictType: conflict.type || 'conflict',
          resolution: this.determineResolution(newMemory, existing),
        });

        // If new memory supersedes existing, mark existing as contradicted
        if (conflict.resolution === 'supersede') {
          // We'll invalidate the existing memory below
          resolved.push(newMemory); // new memory takes precedence
        } else {
          resolved.push(existing); // existing memory keeps precedence
        }
      } else {
        resolved.push(existing);
      }
    }

    return { resolved, contradictions };
  }

  private checkContradiction(a: PersistentMemoryRecord, b: PersistentMemoryRecord): { type?: string; resolution?: string } | null {
    // Same category check
    if (a.category !== b.category) return null;

    const aNorm = (a.content || '').trim().toLowerCase();
    const bNorm = (b.content || '').trim().toLowerCase();

    // Opposite time preferences
    if (
      (/\bacord\w*/.test(aNorm) && /\bdurm\w*|\bhora de dormir/.test(bNorm)) ||
      (/\bacord\w*/.test(bNorm) && /\bdurm\w*|\bhora de dormir/.test(aNorm))
    ) {
      return {
        type: 'conflicting_wake_time',
        resolution: 'supersede', // newer/updated takes precedence
      };
    }

    if (
      (/\b(?:durm\w*|hora de dormir)\b/.test(aNorm) && /\bacord\w*/.test(bNorm)) ||
      (/\b(?:durm\w*|hora de dormir)\b/.test(bNorm) && /\bacord\w*/.test(aNorm))
    ) {
      return {
        type: 'conflicting_sleep_time',
        resolution: 'supersede',
      };
    }

    // Opposite preferences (always/nunca)
    if (
      /\b(nunca|sempre)\b/.test(aNorm) &&
      /\b(nunca|sempre)\b/.test(bNorm) &&
      aNorm !== bNorm
    ) {
      return {
        type: 'conflicting_always_never_preference',
        resolution: 'balance',
      };
    }

    // Conflicting objectives
    if (
      /\bmeta principal\b/.test(aNorm) &&
      /\bmeta principal\b/.test(bNorm) &&
      aNorm !== bNorm
    ) {
      return {
        type: 'conflicting_primary_goal',
        resolution: 'balance',
      };
    }

    return null;
  }

  private determineResolution(
    newMem: PersistentMemoryRecord,
    existingMem: PersistentMemoryRecord
  ): 'supersede' | 'balance' | 'discard_new' {
    // Higher confidence wins
    if (newMem.confidence > existingMem.confidence * 1.2) {
      return 'supersede';
    }
    if (existingMem.confidence > newMem.confidence * 1.2) {
      return 'discard_new';
    }
    // Balance: keep both with adjusted confidences
    return 'balance';
  }

  async cleanupExpiredMemories(): Promise<number> {
    const client = await this.pool.connect();
    try {
      // Mark memories as expired that have expiration set and past due
      const result = await client.query(
        `UPDATE memories 
         SET validity = 'expired', 
             contradiction_id = NULL,
             corrected_from = NULL
         WHERE temporal_expires_at IS NOT NULL 
         AND temporal_expires_at < NOW() 
         AND validity != 'retracted'`
      );
      return result.rowCount || 0;
    } finally {
      client.release();
    }
  }

  async getMemoryStats(): Promise<{
    total: number;
    byLayer: Record<string, number>;
    byCategory: Record<string, number>;
    byValidity: Record<string, number>;
    avgConfidence: number;
  }> {
    const client = await this.pool.connect();
    try {
      const result = await client.query(`
        SELECT 
          COUNT(*) as total,
          layer,
          category,
          validity,
          AVG(confidence) as avg_conf
        FROM memories
        WHERE validity != 'retracted'
        GROUP BY layer, category, validity
        ORDER BY layer, category, validity
      `);

      const byLayer: Record<string, number> = {};
      const byCategory: Record<string, number> = {};
      const byValidity: Record<string, number> = {};

      let totalConfidence = 0;
      let count = 0;

      for (const rawRow of result.rows) {
        const row = rawRow as Record<string, unknown>;
        const layerKey = String(row.layer ?? 'unknown');
        const categoryKey = String(row.category ?? 'unknown');
        const validityKey = String(row.validity ?? 'unknown');
        byLayer[layerKey] = (byLayer[layerKey] || 0) + 1;
        byCategory[categoryKey] = (byCategory[categoryKey] || 0) + 1;
        byValidity[validityKey] = (byValidity[validityKey] || 0) + 1;
        totalConfidence += parseFloat(String(row.avg_conf ?? '0'));
        count++;
      }

      const firstRow = result.rows[0] as Record<string, unknown> | undefined;
      return {
        total: firstRow ? parseInt(String(firstRow.total ?? '0'), 10) : 0,
        byLayer,
        byCategory,
        byValidity,
        avgConfidence: count > 0 ? totalConfidence / count : 0,
      };
    } finally {
      client.release();
    }
  }
}

export default MemoryRepository;
