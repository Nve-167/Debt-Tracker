// Optional Supabase adapter. Loaded before app.js. No production effect without cloud-config.js values.
const CloudSync = {
  enabled: !!(window.DEBT_CLOUD_CONFIG?.url && window.DEBT_CLOUD_CONFIG?.publishableKey),
  client: null, user: null, version: 0, pending: false, conflict: false, error: null,
  _timer: null, _flushing: null, _generation: 0, _refreshing: false,

  snapshot() {
    let planSettings = null;
    try { planSettings = JSON.parse(localStorage.getItem('dt_plan_settings')); } catch {}
    return { loans: DB.getLoans() || [], payments: DB.getPayments() || [], planSettings };
  },
  apply(data) {
    DB._cache.loans = (data.loans || []).map(l => ({ ...l, startDate: normalizePeriod(l.startDate) }));
    DB._cache.payments = (data.payments || []).map(p => ({ ...p, period: normalizePeriod(p.period) }));
    localStorage.setItem('dt_loans', JSON.stringify(DB._cache.loans));
    localStorage.setItem('dt_payments', JSON.stringify(DB._cache.payments));
    if (data.planSettings == null) localStorage.removeItem('dt_plan_settings');
    else localStorage.setItem('dt_plan_settings', JSON.stringify(data.planSettings));
  },
  status() { if (typeof renderSyncStatus === 'function') renderSyncStatus(); },
  async login() {
    const { data } = await this.client.auth.getUser();
    if (data.user) return data.user;
    return new Promise(resolve => {
      const overlay = document.createElement('div');
      overlay.style.cssText = 'position:fixed;inset:0;background:#0f172ae8;display:grid;place-items:center;z-index:99999;padding:16px';
      overlay.innerHTML = '<form style="background:white;border-radius:12px;padding:24px;max-width:390px;width:100%;color:#172033">' +
        '<h2>🔒 Debt Tracker</h2><p>เข้าสู่ระบบส่วนตัวเพื่อซิงก์ข้อมูลทุกอุปกรณ์</p>' +
        '<label>อีเมล<input type="email" required autocomplete="username" style="display:block;width:100%;padding:9px;box-sizing:border-box;margin:6px 0 15px"></label>' +
        '<label>รหัสผ่าน<input type="password" required autocomplete="current-password" style="display:block;width:100%;padding:9px;box-sizing:border-box;margin:6px 0 15px"></label>' +
        '<button style="padding:10px 20px">เข้าสู่ระบบ</button><p role="alert" style="color:#b91c1c"></p></form>';
      document.body.appendChild(overlay);
      overlay.querySelector('form').onsubmit = async e => {
        e.preventDefault();
        const form = e.currentTarget, inputs = form.querySelectorAll('input'), btn = form.querySelector('button');
        btn.disabled = true;
        const { data, error } = await this.client.auth.signInWithPassword({ email: inputs[0].value.trim(), password: inputs[1].value });
        btn.disabled = false;
        if (error || !data.user) { form.querySelector('[role=alert]').textContent = error?.message || 'เข้าสู่ระบบไม่สำเร็จ'; return; }
        overlay.remove();
        resolve(data.user);
      };
    });
  },
  async put(payload) {
    const { data, error } = await this.client.rpc('save_debt_state', {
      p_expected_version: this.version, p_data: payload
    });
    if (error) throw error;
    if (!data?.ok) {
      this.conflict = true;
      throw new Error('ข้อมูลคลาวด์เปลี่ยนบนอีกอุปกรณ์ กรุณา Export JSON จากเครื่องนี้ก่อนรีโหลด');
    }
    this.version = Number(data.version);
  },
  async init() {
    if (!this.enabled) return;
    if (!window.supabase?.createClient) throw new Error('โหลด Supabase SDK ไม่ได้');
    const cfg = window.DEBT_CLOUD_CONFIG;
    this.client = window.supabase.createClient(cfg.url, cfg.publishableKey);
    this.user = await this.login();
    // Never auto-write defaults into a newly created cloud account.
    const local = this.snapshot();
    const { data, error } = await this.client.from('debt_state').select('data,version').eq('owner_id', this.user.id).maybeSingle();
    if (error) throw error;
    if (data) {
      this.version = Number(data.version);
      this.apply(data.data);
    } else {
      if (local.loans.length || local.payments.length || local.planSettings) {
        if (!confirm('พบข้อมูลในเครื่องนี้ ' + local.loans.length + ' บัญชีหนี้ และ ' +
          local.payments.length + ' รายการชำระ\n\nนำขึ้น Supabase เป็นข้อมูลเริ่มต้นหรือไม่?\n' +
          'แนะนำให้ Export JSON สำรองก่อน (Cancel เพื่อหยุดการตั้งค่า)')) {
          throw new Error('ยังไม่ได้ยืนยันนำข้อมูลขึ้นคลาวด์');
        }
      }
      await this.put(local);
    }
    window.addEventListener('beforeunload', e => {
      if (!this.pending && !this._flushing) return;
      e.preventDefault();
      e.returnValue = '';
    });
    window.addEventListener('focus', () => this.refresh());
    this.client.channel('debt_state_watch').on('postgres_changes', {
      event: 'UPDATE', schema: 'public', table: 'debt_state', filter: 'owner_id=eq.' + this.user.id
    }, payload => {
      if (Number(payload.new?.version) > this.version) this.refresh();
    }).subscribe();
    this.status();
  },
  schedule() {
    if (!this.enabled || !this.user) return;
    this.pending = true;
    this._generation++;
    this.error = null;
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.flush().catch(console.error), 400);
    this.status();
  },
  async flush() {
    if (!this.enabled || !this.user) return;
    clearTimeout(this._timer);
    if (this.conflict) throw new Error('พบข้อมูลชนกัน กรุณา Export JSON ก่อนรีโหลด');
    if (this._flushing) return this._flushing;
    this._flushing = (async () => {
      while (this.pending) {
        const generation = this._generation;
        try {
          await this.put(this.snapshot());
          this.pending = generation !== this._generation;
          this.error = null;
        } catch (err) {
          this.error = err.message || String(err);
          this.pending = true;
          throw err;
        } finally { this.status(); }
      }
    })();
    try { await this._flushing; }
    finally { this._flushing = null; this.status(); }
  },
  async refresh() {
    if (!this.client || !this.user || this.pending || this._flushing || this._refreshing || this.conflict) return;
    this._refreshing = true;
    try {
      const { data, error } = await this.client.from('debt_state').select('data,version').eq('owner_id',this.user.id).maybeSingle();
      if (error) throw error;
      if (data && Number(data.version) > this.version) {
        this.version = Number(data.version);
        this.apply(data.data);
        location.reload();
      }
    } catch (err) { console.warn('Cloud refresh failed:', err); }
    finally { this._refreshing = false; }
  },
  async replace(loans, payments) {
    if (this.pending) await this.flush();
    const old = this.snapshot();
    this.apply({ loans, payments, planSettings: old.planSettings });
    this.schedule();
    await this.flush();
  },
  async signOut() {
    if (this.pending) await this.flush();
    await this.client.auth.signOut();
    // Clear the per-user browser cache on logout.
    localStorage.removeItem('dt_loans');
    localStorage.removeItem('dt_payments');
    localStorage.removeItem('dt_plan_settings');
    location.reload();
  }
};
function cloudInitError(message) {
  const overlay = document.createElement('div');
  overlay.style.cssText='position:fixed;inset:0;display:grid;place-items:center;background:#0f172ae8;z-index:99999;padding:20px';
  const pane=document.createElement('section');
  pane.style.cssText='padding:24px;border-radius:12px;max-width:440px;background:white;color:#172033';
  const title=document.createElement('h2'); title.textContent='⚠️ Cloud Sync ยังไม่พร้อม';
  const msg=document.createElement('p'); msg.textContent=message;
  const help=document.createElement('p'); help.textContent='ระบบหยุดการเขียนเพื่อป้องกันข้อมูลในเครื่องกับคลาวด์ไม่ตรงกัน';
  const retry=document.createElement('button'); retry.textContent='ลองใหม่'; retry.onclick=()=>location.reload();
  pane.append(title,msg,help,retry);overlay.append(pane);document.body.appendChild(overlay);
}
