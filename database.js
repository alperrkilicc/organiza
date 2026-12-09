/**
 * ORGANİZA - IndexedDB Kalıcı Veri Yönetimi
 * Sürüm: 1.0.0
 */

const DB_NAME = 'OrganizaDB';
const DB_VERSION = 1;

class OrganizaDatabase {
    constructor() {
        this.db = null;
        this.defaultGroups = [
            { id: 'grp-protokol', name: 'Protokol', color: '#b91c1c' },
            { id: 'grp-kurum', name: 'Kurum temsilcileri', color: '#1d4ed8' },
            { id: 'grp-basin', name: 'Basın', color: '#047857' },
            { id: 'grp-misafir', name: 'Misafir', color: '#4338ca' },
            { id: 'grp-aile', name: 'Aile', color: '#b45309' },
            { id: 'grp-diger', name: 'Diğer', color: '#475569' }
        ];
    }

    /**
     * Veritabanını başlatır ve gerekli object store'ları oluşturur
     */
    async init() {
        return new Promise((resolve, reject) => {
            if (!window.indexedDB) {
                reject(new Error('Tarayıcınız IndexedDB desteklemiyor. Veriler kalıcı olarak saklanamaz.'));
                return;
            }

            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = (event) => {
                console.error('IndexedDB Hatası:', event.target.error);
                reject(new Error('Veritabanı açılamadı: ' + (event.target.error?.message || 'Bilinmeyen hata')));
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Organizasyonlar
                if (!db.objectStoreNames.contains('organizations')) {
                    db.createObjectStore('organizations', { keyPath: 'id' });
                }

                // Katılımcılar
                if (!db.objectStoreNames.contains('participants')) {
                    const partStore = db.createObjectStore('participants', { keyPath: 'id' });
                    partStore.createIndex('orgId', 'orgId', { unique: false });
                }

                // Masalar
                if (!db.objectStoreNames.contains('tables')) {
                    const tableStore = db.createObjectStore('tables', { keyPath: 'id' });
                    tableStore.createIndex('orgId', 'orgId', { unique: false });
                }

                // Salon Alanları (Sahne, Giriş vb.)
                if (!db.objectStoreNames.contains('zones')) {
                    const zoneStore = db.createObjectStore('zones', { keyPath: 'id' });
                    zoneStore.createIndex('orgId', 'orgId', { unique: false });
                }

                // Gruplar
                if (!db.objectStoreNames.contains('groups')) {
                    db.createObjectStore('groups', { keyPath: 'id' });
                }

                // Ayarlar
                if (!db.objectStoreNames.contains('settings')) {
                    db.createObjectStore('settings', { keyPath: 'key' });
                }
            };

            request.onsuccess = async (event) => {
                this.db = event.target.result;
                await this.ensureDefaultGroups();
                resolve(this.db);
            };
        });
    }

    /**
     * Kayıt durumu göstergesini günceller
     */
    setSaveIndicator(state) {
        const badge = document.getElementById('save-status');
        const text = document.getElementById('save-status-text');
        if (!badge || !text) return;

        if (state === 'saving') {
            badge.className = 'status-badge status-saving';
            text.textContent = 'Kaydediliyor...';
        } else {
            badge.className = 'status-badge status-saved';
            text.textContent = 'Kaydedildi';
        }
    }

    /**
     * Varsayılan gruplar yoksa ekler
     */
    async ensureDefaultGroups() {
        const existing = await this.getAll('groups');
        if (existing.length === 0) {
            for (const grp of this.defaultGroups) {
                await this.put('groups', grp);
            }
        }
    }

    /**
     * Genel Tekil Kayıt Ekleme/Güncelleme
     */
    async put(storeName, data) {
        this.setSaveIndicator('saving');
        return new Promise((resolve, reject) => {
            try {
                const tx = this.db.transaction(storeName, 'readwrite');
                const store = tx.objectStore(storeName);
                const req = store.put(data);

                tx.oncomplete = () => {
                    setTimeout(() => this.setSaveIndicator('saved'), 150);
                    resolve(data);
                };
                tx.onerror = (e) => {
                    this.setSaveIndicator('saved');
                    reject(new Error('Kayıt hatası (Depolama kotası dolmuş olabilir): ' + e.target.error?.message));
                };
            } catch (err) {
                this.setSaveIndicator('saved');
                reject(err);
            }
        });
    }

    /**
     * Toplu Kayıt Ekleme/Güncelleme
     */
    async putMany(storeName, items) {
        if (!items || items.length === 0) return;
        this.setSaveIndicator('saving');
        return new Promise((resolve, reject) => {
            try {
                const tx = this.db.transaction(storeName, 'readwrite');
                const store = tx.objectStore(storeName);
                for (const item of items) {
                    store.put(item);
                }
                tx.oncomplete = () => {
                    setTimeout(() => this.setSaveIndicator('saved'), 150);
                    resolve(true);
                };
                tx.onerror = (e) => {
                    this.setSaveIndicator('saved');
                    reject(new Error('Toplu kayıt hatası: ' + e.target.error?.message));
                };
            } catch (err) {
                this.setSaveIndicator('saved');
                reject(err);
            }
        });
    }

    /**
     * Tüm Kayıtları Getir
     */
    async getAll(storeName) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const req = store.getAll();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = (e) => reject(e.target.error);
        });
    }

    /**
     * Organizasyon ID'sine Göre Kayıtları Getir
     */
    async getByOrgId(storeName, orgId) {
        if (!orgId) return [];
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readonly');
            const store = tx.objectStore(storeName);
            const index = store.index('orgId');
            const req = index.getAll(orgId);
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = (e) => reject(e.target.error);
        });
    }

    /**
     * Tekil Kayıt Sil
     */
    async delete(storeName, id) {
        this.setSaveIndicator('saving');
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            store.delete(id);
            tx.oncomplete = () => {
                setTimeout(() => this.setSaveIndicator('saved'), 150);
                resolve(true);
            };
            tx.onerror = (e) => reject(e.target.error);
        });
    }

    /**
     * Bir Mağazayı Tamamen Temizle
     */
    async clearStore(storeName) {
        return new Promise((resolve, reject) => {
            const tx = this.db.transaction(storeName, 'readwrite');
            const store = tx.objectStore(storeName);
            store.clear();
            tx.oncomplete = () => resolve(true);
            tx.onerror = (e) => reject(e.target.error);
        });
    }

    /**
     * Bir Organizasyonu Tüm Bağlı Verileriyle Sil
     */
    async deleteOrganizationCascade(orgId) {
        const parts = await this.getByOrgId('participants', orgId);
        const tables = await this.getByOrgId('tables', orgId);
        const zones = await this.getByOrgId('zones', orgId);

        for (const p of parts) await this.delete('participants', p.id);
        for (const t of tables) await this.delete('tables', t.id);
        for (const z of zones) await this.delete('zones', z.id);
        await this.delete('organizations', orgId);
    }

    /**
     * Tam Sistem Yedeği Oluştur
     */
    async exportFullBackup() {
        const backup = {
            app: 'ORGANIZA',
            version: '1.0.0',
            exportedAt: new Date().toISOString(),
            data: {
                organizations: await this.getAll('organizations'),
                participants: await this.getAll('participants'),
                tables: await this.getAll('tables'),
                zones: await this.getAll('zones'),
                groups: await this.getAll('groups'),
                settings: await this.getAll('settings')
            }
        };
        return backup;
    }

    /**
     * Yedek Dosyasını Doğrula
     */
    validateBackup(parsed) {
        if (!parsed || typeof parsed !== 'object') return false;
        if (parsed.app !== 'ORGANIZA' || !parsed.version || !parsed.data) return false;
        const requiredStores = ['organizations', 'participants', 'tables', 'groups'];
        for (const key of requiredStores) {
            if (!Array.isArray(parsed.data[key])) return false;
        }
        return true;
    }

    /**
     * Yedekten Geri Yükle
     * @param {Object} backupData 
     * @param {String} mode - 'replace' veya 'merge'
     */
    async restoreBackup(backupData, mode = 'replace') {
        if (!this.validateBackup(backupData)) {
            throw new Error('Geçersiz veya bozuk ORGANİZA yedek dosyası.');
        }

        const stores = ['organizations', 'participants', 'tables', 'zones', 'groups', 'settings'];

        if (mode === 'replace') {
            for (const s of stores) {
                await this.clearStore(s);
            }
        }

        for (const s of stores) {
            if (Array.isArray(backupData.data[s])) {
                await this.putMany(s, backupData.data[s]);
            }
        }

        await this.ensureDefaultGroups();
    }
}

window.db = new OrganizaDatabase();