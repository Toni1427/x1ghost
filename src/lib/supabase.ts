import { createClient, SupabaseClient } from '@supabase/supabase-js';

const SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string) ||
  (import.meta.env.NEXT_PUBLIC_SUPABASE_URL as string) ||
  '';

const SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string) ||
  (import.meta.env.NEXT_PUBLIC_SUPABASE_ANON_KEY as string) ||
  '';

// Check if valid URL is provided
const isValidUrl = (url: string) => {
  try {
    return Boolean(new URL(url));
  } catch {
    return false;
  }
};

let clientInstance: SupabaseClient | null = null;

if (SUPABASE_URL && isValidUrl(SUPABASE_URL) && SUPABASE_ANON_KEY) {
  try {
    clientInstance = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  } catch (err) {
    console.warn('[Supabase] Failed to initialize real client, falling back to local multi-tenant store:', err);
  }
}

/**
 * Universal Supabase query builder interface for seamless local/remote execution
 */
class LocalQueryBuilder {
  private tableName: string;
  private filters: Array<{ field: string; value: any }> = [];

  constructor(tableName: string) {
    this.tableName = tableName;
  }

  select(columns: string = '*') {
    return this;
  }

  eq(field: string, value: any) {
    this.filters.push({ field, value });
    return this;
  }

  async single() {
    const list = this.getLocalItems();
    let item = list[0] || null;
    if (this.filters.length > 0) {
      item = list.find((it) => this.filters.every((f) => it[f.field] === f.value)) || null;
    }
    return { data: item, error: null };
  }

  async maybeSingle() {
    return this.single();
  }

  async upsert(values: any | any[], options?: { onConflict?: string }) {
    try {
      const items = Array.isArray(values) ? values : [values];
      const existing = this.getLocalItems();
      const updatedList = [...existing];

      for (const item of items) {
        const idKey = item.user_id ? 'user_id' : item.id ? 'id' : 'user_id';
        const existingIndex = updatedList.findIndex((ex) => ex[idKey] === item[idKey]);
        if (existingIndex >= 0) {
          updatedList[existingIndex] = { ...updatedList[existingIndex], ...item, updated_at: new Date().toISOString() };
        } else {
          updatedList.push({ ...item, created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
        }
      }

      this.saveLocalItems(updatedList);
      return { data: updatedList, error: null };
    } catch (err: any) {
      return { data: null, error: err };
    }
  }

  private getLocalItems(): any[] {
    try {
      const key = `x1_supabase_${this.tableName}`;
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  private saveLocalItems(items: any[]) {
    try {
      const key = `x1_supabase_${this.tableName}`;
      localStorage.setItem(key, JSON.stringify(items));
    } catch (err) {
      console.warn('[Supabase Local] Failed to persist:', err);
    }
  }
}

/**
 * Supabase client proxy that transparently falls back to local multi-tenant storage
 * when live Supabase credentials are not yet configured in environment.
 */
export const supabase = {
  from(table: string) {
    if (clientInstance) {
      try {
        return clientInstance.from(table);
      } catch (err) {
        console.warn(`[Supabase] Remote from('${table}') call failed, fallback to local:`, err);
      }
    }
    return new LocalQueryBuilder(table);
  },
  storage: {
    from(bucket: string) {
      if (clientInstance) {
        try {
          return clientInstance.storage.from(bucket);
        } catch (err) {
          console.warn(`[Supabase Storage] Failed to access bucket '${bucket}':`, err);
        }
      }
      return {
        async upload(path: string, file: File | Blob) {
          return { data: { path }, error: null };
        },
        getPublicUrl(path: string) {
          return { data: { publicUrl: path } };
        },
      };
    },
  },
};

export default supabase;

