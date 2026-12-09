/**
 * ORGANİZA - Ana Uygulama Kontrolcüsü
 */

class OrganizaApp {
    constructor() {
        this.state = {
            organizations: [],
            activeOrgId: null,
            participants: [],
            tables: [],
            zones: [],
            groups: [],
            selectedParticipantIds: new Set()
        };
        this.deferredInstallPrompt = null;
        this.confirmResolver = null;
        this.pendingBackupData = null;
    }

    /**
     * Uygulamayı başlatır
     */
    async init() {
        try {
            await db.init();
            this.bindNavigation();
            this.bindNetworkStatus();
            this.bindPWAInstall();
            this.bindFormsAndModals();
            seating.init();
            exporter.init();

            await this.loadInitialData();
            this.registerServiceWorker();
        } catch (err) {
            console.error('Başlatma Hatası:', err);
            this.showToast('Uygulama başlatılırken hata oluştu: ' + err.message, 'error');
        }
    }

    /**
     * Başlangıç verilerini IndexedDB'den yükler
     */
    async loadInitialData() {
        this.state.organizations = await db.getAll('organizations');
        this.state.groups = await db.getAll('groups');

        const settings = await db.getAll('settings');
        const lastOrgSetting = settings.find(s => s.key === 'activeOrgId');

        if (lastOrgSetting && this.state.organizations.some(o => o.id === lastOrgSetting.value)) {
            this.state.activeOrgId = lastOrgSetting.value;
        } else if (this.state.organizations.length > 0) {
            this.state.activeOrgId = this.state.organizations[0].id;
        }

        await this.switchOrganization(this.state.activeOrgId, false);
        this.renderOrganizations();
        this.updateStats();
    }

    /**
     * Aktif organizasyonu değiştirir ve ilgili tüm verileri yükler
     */
    async switchOrganization(orgId, notify = true) {
        this.state.activeOrgId = orgId || null;
        this.state.selectedParticipantIds.clear();

        if (orgId) {
            await db.put('settings', { key: 'activeOrgId', value: orgId });
            this.state.participants = await db.getByOrgId('participants', orgId);
            this.state.tables = await db.getByOrgId('tables', orgId);
            this.state.zones = await db.getByOrgId('zones', orgId);
        } else {
            this.state.participants = [];
            this.state.tables = [];
            this.state.zones = [];
        }

        this.updateOrgSelectorUI();
        this.renderOrganizations();
        this.renderParticipantsTable();
        this.populateGroupSelects();
        this.populateLookupTables();
        seating.selectedElement = null;
        document.getElementById('seating-inspector').classList.add('hidden');
        seating.refresh();
        this.updateStats();

        if (notify && orgId) {
            const org = this.getActiveOrg();
            this.showToast(`"${org.name}" organizasyonuna geçildi.`, 'success');
        }
    }

    getActiveOrg() {
        return this.state.organizations.find(o => o.id === this.state.activeOrgId) || null;
    }

    getGroupById(groupId) {
        return this.state.groups.find(g => g.id === groupId) || this.state.groups[0];
    }

    async touchActiveOrg() {
        const org = this.getActiveOrg();
        if (org) {
            org.updatedAt = new Date().toISOString();
            await db.put('organizations', org);
            this.renderRecentOrgs();
        }
    }

    /**
     * Üst başlık ve yan menüdeki organizasyon seçiciyi günceller
     */
    updateOrgSelectorUI() {
        const select = document.getElementById('global-org-select');
        const badge = document.getElementById('active-org-badge');
        const subtitle = document.getElementById('participants-org-subtitle');
        const warning = document.getElementById('participants-no-org-warning');
        const workspace = document.getElementById('participants-workspace');

        select.innerHTML = '<option value="">Organizasyon Seçiniz...</option>';
        this.state.organizations.forEach(org => {
            const opt = document.createElement('option');
            opt.value = org.id;
            opt.textContent = org.name;
            if (org.id === this.state.activeOrgId) opt.selected = true;
            select.appendChild(opt);
        });

        const activeOrg = this.getActiveOrg();
        if (activeOrg) {
            badge.textContent = `${activeOrg.name} (${activeOrg.date})`;
            subtitle.textContent = `${activeOrg.name} – ${activeOrg.venue}`;
            warning.classList.add('hidden');
            workspace.classList.remove('hidden');
        } else {
            badge.textContent = 'Aktif Organizasyon Seçilmedi';
            subtitle.textContent = 'Lütfen önce bir organizasyon oluşturun veya seçin';
            warning.classList.remove('hidden');
            workspace.classList.add('hidden');
        }
    }

    /**
     * Sayfa (Sekme) Geçişlerini Yönetir
     */
    bindNavigation() {
        const allNavBtns = document.querySelectorAll('.nav-item, .mobile-nav-item');
        allNavBtns.forEach(btn => {
            btn.addEventListener('click', () => {
                const viewName = btn.dataset.view;
                this.navigate(viewName);
            });
        });

        document.getElementById('global-org-select').addEventListener('change', (e) => {
            this.switchOrganization(e.target.value, true);
        });
    }

    navigate(viewName) {
        document.querySelectorAll('.view-section').forEach(sec => sec.classList.remove('active'));
        const target = document.getElementById(`view-${viewName}`);
        if (target) target.classList.add('active');

        document.querySelectorAll('.nav-item, .mobile-nav-item').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.view === viewName);
        });

        if (viewName === 'seating') {
            seating.refresh();
        } else if (viewName === 'lookup') {
            this.populateLookupTables();
        } else if (viewName === 'dashboard') {
            this.updateStats();
        }
    }

    /**
     * Çevrimiçi / Çevrimdışı Durum Göstergesi
     */
    bindNetworkStatus() {
        const updateStatus = () => {
            const badge = document.getElementById('network-status');
            const text = document.getElementById('network-status-text');
            if (navigator.onLine) {
                badge.className = 'status-badge status-online';
                text.textContent = 'Çevrimiçi';
            } else {
                badge.className = 'status-badge status-offline';
                text.textContent = 'Çevrimdışı Mod';
            }
        };
        window.addEventListener('online', updateStatus);
        window.addEventListener('offline', updateStatus);
        updateStatus();
    }

    /**
     * PWA Kurulum Olayları (Android beforeinstallprompt & iOS Rehberi)
     */
    bindPWAInstall() {
        const installBtn = document.getElementById('pwa-install-btn');
        const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

        if (isStandalone) return; // Zaten yüklüyse gösterme

        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            this.deferredInstallPrompt = e;
            installBtn.classList.remove('hidden');
        });

        installBtn.addEventListener('click', async () => {
            if (this.deferredInstallPrompt) {
                this.deferredInstallPrompt.prompt();
                const { outcome } = await this.deferredInstallPrompt.userChoice;
                if (outcome === 'accepted') {
                    installBtn.classList.add('hidden');
                }
                this.deferredInstallPrompt = null;
            }
        });

        window.addEventListener('appinstalled', () => {
            installBtn.classList.add('hidden');
            this.showToast('ORGANİZA cihazınıza başarıyla yüklendi!', 'success');
        });

        // iOS Safari kontrolü (İlk ziyarette bir kez bilgilendirme butonu göster)
        const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
        if (isIOS && !isStandalone) {
            installBtn.classList.remove('hidden');
            installBtn.querySelector('span').textContent = 'Ana Ekrana Ekle';
            installBtn.onclick = () => this.openModal('modal-ios-guide');
        }
    }

    /**
     * Service Worker Kaydı (Göreceli Yol ile GitHub Pages Uyumlu)
     */
    registerServiceWorker() {
        if ('serviceWorker' in navigator) {
            window.addEventListener('load', () => {
                navigator.serviceWorker.register('./sw.js')
                    .then(reg => {
                        reg.onupdatefound = () => {
                            const newWorker = reg.installing;
                            newWorker.onstatechange = () => {
                                if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                                    this.showToast('Uygulama güncellendi. Yeni sürüm için sayfayı yenileyebilirsiniz.', 'success');
                                }
                            };
                        };
                    })
                    .catch(err => console.warn('Service Worker kaydı:', err));
            });
        }
    }

    /**
     * Tüm Form ve Buton Olaylarını Bağlar
     */
    bindFormsAndModals() {
        document.getElementById('modal-backdrop').addEventListener('click', () => this.closeModals());

        // Örnek Organizasyon Yükle
        document.getElementById('btn-load-sample').addEventListener('click', () => this.createSampleOrganization());

        // Yeni Organizasyon
        document.getElementById('btn-new-org').addEventListener('click', () => this.openOrgModal());
        document.getElementById('form-org').addEventListener('submit', (e) => this.saveOrganizationForm(e));

        // Katılımcı Ekleme
        document.getElementById('btn-add-participant').addEventListener('click', () => {
            if (!this.state.activeOrgId) return this.showToast('Önce organizasyon seçin.', 'warning');
            this.openParticipantModal();
        });
        document.getElementById('form-participant').addEventListener('submit', (e) => this.saveParticipantForm(e));

        // Katılımcı Filtreleri
        ['filter-search', 'filter-institution', 'filter-group', 'filter-status', 'filter-sort'].forEach(id => {
            document.getElementById(id).addEventListener('input', () => this.renderParticipantsTable());
        });

        // Toplu Seçim
        document.getElementById('select-all-participants').addEventListener('change', (e) => {
            const checkboxes = document.querySelectorAll('.part-row-checkbox');
            checkboxes.forEach(cb => {
                cb.checked = e.target.checked;
                if (e.target.checked) this.state.selectedParticipantIds.add(cb.value);
                else this.state.selectedParticipantIds.delete(cb.value);
            });
            this.updateBulkActionBar();
        });

        // Toplu Masa Atama
        document.getElementById('btn-bulk-assign').addEventListener('click', async () => {
            const tableId = document.getElementById('bulk-assign-table-select').value;
            if (!tableId) return;
            for (const pId of this.state.selectedParticipantIds) {
                await seating.assignParticipantToTable(pId, tableId);
            }
            this.state.selectedParticipantIds.clear();
            this.updateBulkActionBar();
        });

        // Toplu Silme
        document.getElementById('btn-bulk-delete').addEventListener('click', async () => {
            const count = this.state.selectedParticipantIds.size;
            if (count === 0) return;
            const ok = await this.askConfirm('Toplu Silme', `Seçili ${count} katılımcıyı silmek istediğinize emin misiniz?`);
            if (!ok) return;

            for (const id of this.state.selectedParticipantIds) {
                await db.delete('participants', id);
            }
            this.state.participants = this.state.participants.filter(p => !this.state.selectedParticipantIds.has(p.id));
            this.state.selectedParticipantIds.clear();
            await this.touchActiveOrg();
            this.renderParticipantsTable();
            seating.refresh();
            this.updateStats();
            this.showToast(`${count} katılımcı silindi.`, 'success');
        });

        // Excel & Toplu Yapıştır & Gruplar
        document.getElementById('btn-import-excel').addEventListener('click', () => {
            if (!this.state.activeOrgId) return this.showToast('Önce organizasyon seçin.', 'warning');
            document.getElementById('excel-file-input').value = '';
            document.getElementById('excel-mapping-area').classList.add('hidden');
            this.openModal('modal-excel');
        });

        document.getElementById('btn-bulk-paste').addEventListener('click', () => {
            if (!this.state.activeOrgId) return this.showToast('Önce organizasyon seçin.', 'warning');
            this.populateGroupSelects();
            this.openModal('modal-bulk-paste');
        });

        document.getElementById('btn-process-bulk-paste').addEventListener('click', () => this.processBulkPaste());

        document.getElementById('btn-manage-groups').addEventListener('click', () => {
            this.renderGroupsModal();
            this.openModal('modal-groups');
        });

        document.getElementById('form-add-group').addEventListener('submit', async (e) => {
            e.preventDefault();
            const nameInput = document.getElementById('new-group-name');
            const colorInput = document.getElementById('new-group-color');
            const name = nameInput.value.trim();
            if (!name) return;

            const newGrp = {
                id: 'grp-' + Date.now(),
                name,
                color: colorInput.value
            };
            await db.put('groups', newGrp);
            this.state.groups.push(newGrp);
            nameInput.value = '';
            this.renderGroupsModal();
            this.populateGroupSelects();
            this.renderParticipantsTable();
            this.showToast('Yeni grup eklendi.', 'success');
        });

        // Salon Masa ve Alan Ekleme
        document.getElementById('btn-add-table').addEventListener('click', () => {
            if (!this.state.activeOrgId) return this.showToast('Önce organizasyon seçin.', 'warning');
            document.getElementById('new-table-number').value = this.state.tables.length + 1;
            this.openModal('modal-add-table');
        });

        document.getElementById('form-add-table').addEventListener('submit', async (e) => {
            e.preventDefault();
            const number = document.getElementById('new-table-number').value.trim();
            const capacity = parseInt(document.getElementById('new-table-capacity').value, 10);
            const type = document.getElementById('new-table-type').value;
            const color = document.getElementById('new-table-color').value;

            if (!number || isNaN(capacity) || capacity < 1) {
                return this.showToast('Geçerli bir masa numarası ve kapasite girin.', 'error');
            }

            // Masa boyutlarını türe göre ayarla
            let width = 105;
            let height = 105;
            if (type === 'rectangle' || type === 'protocol') {
                width = 160;
                height = 75;
            }

            const newTable = {
                id: 'tbl-' + Date.now(),
                orgId: this.state.activeOrgId,
                number,
                capacity,
                type,
                color,
                xRatio: Number((0.1 + (this.state.tables.length % 5) * 0.16).toFixed(4)),
                yRatio: Number((0.15 + Math.floor(this.state.tables.length / 5) * 0.22).toFixed(4)),
                width,
                height,
                rotation: 0
            };

            await db.put('tables', newTable);
            this.state.tables.push(newTable);
            await this.touchActiveOrg();
            this.closeModals();
            seating.refresh();
            this.updateStats();
            this.showToast(`Masa ${number} (${capacity} kişilik) salona eklendi.`, 'success');
        });

        document.getElementById('btn-add-zone').addEventListener('click', () => {
            if (!this.state.activeOrgId) return this.showToast('Önce organizasyon seçin.', 'warning');
            this.openModal('modal-add-zone');
        });

        document.getElementById('new-zone-type').addEventListener('change', (e) => {
            document.getElementById('new-zone-label').value = e.target.value.toLocaleUpperCase('tr-TR');
        });

        document.getElementById('form-add-zone').addEventListener('submit', async (e) => {
            e.preventDefault();
            const type = document.getElementById('new-zone-type').value;
            const label = document.getElementById('new-zone-label').value.trim() || type;

            const newZone = {
                id: 'zone-' + Date.now(),
                orgId: this.state.activeOrgId,
                type,
                label,
                xRatio: 0.35,
                yRatio: 0.03,
                wRatio: 0.30,
                hRatio: 0.08
            };

            await db.put('zones', newZone);
            this.state.zones.push(newZone);
            this.closeModals();
            seating.refresh();
            this.showToast(`${label} alanı eklendi.`, 'success');
        });

        // Otomatik Yerleştirme Modalı
        document.getElementById('btn-auto-seat').addEventListener('click', () => {
            if (!this.state.activeOrgId) return this.showToast('Önce organizasyon seçin.', 'warning');
            const sel = document.getElementById('auto-seat-protocol-tables');
            sel.innerHTML = this.state.tables.map(t =>
                `<option value="${t.id}">Masa ${this.escapeHtml(t.number)} (${t.capacity} Kişilik)</option>`
            ).join('');
            this.openModal('modal-auto-seat');
        });

        document.getElementById('btn-execute-auto-seat').addEventListener('click', async () => {
            const sel = document.getElementById('auto-seat-protocol-tables');
            const protoIds = Array.from(sel.selectedOptions).map(o => o.value);
            this.closeModals();
            await seating.executeAutoSeating(protoIds);
        });

        // Hızlı Sorgulama Sekmeleri ve Arama
        document.querySelectorAll('.lookup-tab').forEach(tab => {
            tab.addEventListener('click', () => {
                document.querySelectorAll('.lookup-tab').forEach(t => t.classList.remove('active'));
                tab.classList.add('active');
                const mode = tab.dataset.tab;
                document.getElementById('lookup-person-box').classList.toggle('hidden', mode !== 'person');
                document.getElementById('lookup-table-box').classList.toggle('hidden', mode !== 'table');
            });
        });

        document.getElementById('lookup-person-input').addEventListener('input', (e) => {
            this.performPersonLookup(e.target.value);
        });

        document.getElementById('lookup-table-select').addEventListener('change', (e) => {
            this.performTableLookup(e.target.value);
        });

        // Yedekleme ve Geri Yükleme
        document.getElementById('btn-create-backup').addEventListener('click', async () => {
            const backup = await db.exportFullBackup();
            const jsonStr = JSON.stringify(backup, null, 2);
            const blob = new Blob([jsonStr], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `ORGANIZA_Yedek_${new Date().toISOString().slice(0, 10)}.json`;
            a.click();
            URL.revokeObjectURL(url);
            this.showToast('Tam sistem yedeği JSON olarak indirildi.', 'success');
        });

        document.getElementById('backup-file-input').addEventListener('change', async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            try {
                const text = await file.text();
                const parsed = JSON.parse(text);
                if (!db.validateBackup(parsed)) {
                    throw new Error('Dosya yapısı geçersiz veya bozuk.');
                }
                this.pendingBackupData = parsed;
                const previewBox = document.getElementById('backup-preview-box');
                const detailsList = document.getElementById('backup-preview-details');
                previewBox.classList.remove('hidden');
                detailsList.innerHTML = `
                    <li><strong>Sürüm:</strong> ${parsed.version}</li>
                    <li><strong>Yedek Tarihi:</strong> ${new Date(parsed.exportedAt).toLocaleString('tr-TR')}</li>
                    <li><strong>Organizasyon Sayısı:</strong> ${parsed.data.organizations.length}</li>
                    <li><strong>Toplam Katılımcı:</strong> ${parsed.data.participants.length}</li>
                    <li><strong>Toplam Masa:</strong> ${parsed.data.tables.length}</li>
                `;
            } catch (err) {
                this.pendingBackupData = null;
                document.getElementById('backup-preview-box').classList.add('hidden');
                this.showToast('Geçersiz yedek dosyası: ' + err.message, 'error');
            }
        });

        document.getElementById('btn-restore-merge').addEventListener('click', () => this.executeRestore('merge'));
        document.getElementById('btn-restore-replace').addEventListener('click', () => this.executeRestore('replace'));

        document.getElementById('btn-wipe-all-data').addEventListener('click', async () => {
            const ok = await this.askConfirm('Tüm Verileri Sil', 'DİKKAT! Cihazdaki tüm organizasyonlar, katılımcılar ve masa planları kalıcı olarak silinecektir. Onaylıyor musunuz?');
            if (!ok) return;
            for (const store of ['organizations', 'participants', 'tables', 'zones', 'settings']) {
                await db.clearStore(store);
            }
            this.state.activeOrgId = null;
            await this.loadInitialData();
            this.showToast('Tüm veriler sıfırlandı.', 'success');
        });

        document.getElementById('btn-show-ios-guide').addEventListener('click', () => this.openModal('modal-ios-guide'));
    }

    async executeRestore(mode) {
        if (!this.pendingBackupData) return;
        const msg = mode === 'replace'
            ? 'Mevcut veriler silinip yerine yedek dosyası yüklenecek. Devam edilsin mi?'
            : 'Yedek dosyasındaki kayıtlar mevcut verilerinizin üzerine eklenecek. Devam edilsin mi?';

        const ok = await this.askConfirm('Yedekten Geri Yükle', msg);
        if (!ok) return;

        try {
            await db.restoreBackup(this.pendingBackupData, mode);
            document.getElementById('backup-preview-box').classList.add('hidden');
            document.getElementById('backup-file-input').value = '';
            this.pendingBackupData = null;
            await this.loadInitialData();
            this.showToast('Yedek başarıyla geri yüklendi.', 'success');
        } catch (err) {
            this.showToast('Geri yükleme hatası: ' + err.message, 'error');
        }
    }

    /**
     * Kontrol Paneli İstatistiklerini Gerçek Verilerden Hesaplar
     */
    async updateStats() {
        const allOrgs = await db.getAll('organizations');
        const allParticipants = await db.getAll('participants');
        const allTables = await db.getAll('tables');

        // Aktif organizasyon varsa onun detaylarını, yoksa genel toplamları hesapla
        const targetParts = this.state.activeOrgId ? this.state.participants : allParticipants;
        const targetTables = this.state.activeOrgId ? this.state.tables : allTables;

        const totalCapacity = targetTables.reduce((sum, t) => sum + (parseInt(t.capacity, 10) || 0), 0);
        const seatedCount = targetParts.filter(p => p.tableId).length;
        const unseatedCount = targetParts.length - seatedCount;

        document.getElementById('stat-total-orgs').textContent = allOrgs.length;
        document.getElementById('stat-total-participants').textContent = targetParts.length;
        document.getElementById('stat-total-tables').textContent = targetTables.length;
        document.getElementById('stat-total-capacity').textContent = totalCapacity;
        document.getElementById('stat-seated-count').textContent = seatedCount;
        document.getElementById('stat-unseated-count').textContent = unseatedCount;

        this.renderRecentOrgs();
    }

    renderRecentOrgs() {
        const createdBox = document.getElementById('recent-created-orgs');
        const updatedBox = document.getElementById('recent-updated-orgs');

        if (this.state.organizations.length === 0) {
            createdBox.innerHTML = '<div class="empty-state-sm">Henüz organizasyon bulunmuyor.</div>';
            updatedBox.innerHTML = '<div class="empty-state-sm">Henüz düzenleme kaydı bulunmuyor.</div>';
            return;
        }

        const byCreated = [...this.state.organizations]
            .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
            .slice(0, 5);

        const byUpdated = [...this.state.organizations]
            .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt))
            .slice(0, 5);

        const renderList = (list) => list.map(o => `
            <div class="flex-between" style="padding:0.75rem 1rem; border-bottom:1px solid var(--border-color);">
                <div>
                    <strong class="text-sm">${this.escapeHtml(o.name)}</strong>
                    <div class="text-xs text-muted">${this.escapeHtml(o.type)} • ${o.date}</div>
                </div>
                <button class="btn btn-outline btn-sm" onclick="app.switchOrganization('${o.id}'); app.navigate('seating');">Planı Aç</button>
            </div>
        `).join('');

        createdBox.innerHTML = renderList(byCreated);
        updatedBox.innerHTML = renderList(byUpdated);
    }

    /**
     * Organizasyon Listesini Render Eder
     */
    renderOrganizations() {
        const container = document.getElementById('organizations-list');
        container.innerHTML = '';

        if (this.state.organizations.length === 0) {
            container.innerHTML = `
                <div class="card p-4 text-center" style="grid-column: 1 / -1;">
                    <p class="text-muted mb-3">Henüz oluşturulmuş bir organizasyon bulunmuyor.</p>
                    <div class="action-group" style="justify-content:center;">
                        <button class="btn btn-primary" onclick="app.openOrgModal()">+ İlk Organizasyonu Oluştur</button>
                        <button class="btn btn-secondary" onclick="app.createSampleOrganization()">Örnek Organizasyon Yükle</button>
                    </div>
                </div>
            `;
            return;
        }

        for (const org of this.state.organizations) {
            const isActive = org.id === this.state.activeOrgId;
            const card = document.createElement('div');
            card.className = 'org-card' + (isActive ? ' active-org' : '');
            card.innerHTML = `
                <div>
                    <div class="flex-between mb-2">
                        <span class="org-type-badge">${this.escapeHtml(org.type)}</span>
                        ${isActive ? '<span class="seat-badge">Aktif Çalışılan</span>' : ''}
                    </div>
                    <h3 class="mb-1">${this.escapeHtml(org.name)}</h3>
                    <p class="text-sm text-muted mb-2">${org.date} ${org.time} • ${this.escapeHtml(org.venue)}</p>
                    <p class="text-xs text-muted mb-3">${this.escapeHtml(org.description || 'Açıklama girilmemiş.')}</p>
                </div>
                <div class="action-group border-top pt-3">
                    ${!isActive ? `<button class="btn btn-primary btn-sm" data-action="select">Seç</button>` : ''}
                    <button class="btn btn-secondary btn-sm" data-action="edit">Düzenle</button>
                    <button class="btn btn-outline btn-sm" data-action="copy">Kopyala</button>
                    <button class="btn btn-danger btn-sm" data-action="delete">Sil</button>
                </div>
            `;

            card.querySelector('[data-action="select"]')?.addEventListener('click', () => this.switchOrganization(org.id));
            card.querySelector('[data-action="edit"]').addEventListener('click', () => this.openOrgModal(org));
            card.querySelector('[data-action="copy"]').addEventListener('click', () => this.duplicateOrganization(org));
            card.querySelector('[data-action="delete"]').addEventListener('click', () => this.deleteOrganization(org.id));

            container.appendChild(card);
        }
    }

    openOrgModal(org = null) {
        document.getElementById('modal-org-title').textContent = org ? 'Organizasyonu Düzenle' : 'Yeni Organizasyon Oluştur';
        document.getElementById('org-id').value = org ? org.id : '';
        document.getElementById('org-name').value = org ? org.name : '';
        document.getElementById('org-type').value = org ? org.type : 'Toplantı';
        document.getElementById('org-venue').value = org ? org.venue : '';
        document.getElementById('org-date').value = org ? org.date : new Date().toISOString().slice(0, 10);
        document.getElementById('org-time').value = org ? org.time : '19:00';
        document.getElementById('org-desc').value = org ? (org.description || '') : '';
        this.openModal('modal-org');
    }

    async saveOrganizationForm(e) {
        e.preventDefault();
        const id = document.getElementById('org-id').value;
        const now = new Date().toISOString();

        const orgData = {
            id: id || 'org-' + Date.now(),
            name: document.getElementById('org-name').value.trim(),
            type: document.getElementById('org-type').value,
            venue: document.getElementById('org-venue').value.trim(),
            date: document.getElementById('org-date').value,
            time: document.getElementById('org-time').value,
            description: document.getElementById('org-desc').value.trim(),
            createdAt: id ? (this.state.organizations.find(o => o.id === id)?.createdAt || now) : now,
            updatedAt: now
        };

        await db.put('organizations', orgData);
        if (id) {
            const idx = this.state.organizations.findIndex(o => o.id === id);
            if (idx >= 0) this.state.organizations[idx] = orgData;
        } else {
            this.state.organizations.push(orgData);
        }

        this.closeModals();
        await this.switchOrganization(orgData.id, false);
        this.showToast('Organizasyon kaydedildi.', 'success');
    }

    async duplicateOrganization(sourceOrg) {
        const newOrgId = 'org-' + Date.now();
        const now = new Date().toISOString();
        const newOrg = {
            ...sourceOrg,
            id: newOrgId,
            name: sourceOrg.name + ' (Kopya)',
            createdAt: now,
            updatedAt: now
        };

        const srcTables = await db.getByOrgId('tables', sourceOrg.id);
        const srcZones = await db.getByOrgId('zones', sourceOrg.id);
        const srcParts = await db.getByOrgId('participants', sourceOrg.id);

        const tableIdMap = {};
        const newTables = srcTables.map(t => {
            const nid = 'tbl-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4);
            tableIdMap[t.id] = nid;
            return { ...t, id: nid, orgId: newOrgId };
        });

        const newZones = srcZones.map(z => ({
            ...z,
            id: 'zone-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
            orgId: newOrgId
        }));

        const newParts = srcParts.map(p => ({
            ...p,
            id: 'part-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
            orgId: newOrgId,
            tableId: p.tableId ? (tableIdMap[p.tableId] || null) : null
        }));

        await db.put('organizations', newOrg);
        await db.putMany('tables', newTables);
        await db.putMany('zones', newZones);
        await db.putMany('participants', newParts);

        this.state.organizations.push(newOrg);
        await this.switchOrganization(newOrgId, false);
        this.showToast('Organizasyon tüm katılımcı ve masa planıyla kopyalandı.', 'success');
    }

    async deleteOrganization(orgId) {
        const org = this.state.organizations.find(o => o.id === orgId);
        const ok = await this.askConfirm('Organizasyonu Sil', `"${org?.name}" organizasyonunu ve içindeki tüm katılımcı ile masa kayıtlarını silmek istediğinize emin misiniz?`);
        if (!ok) return;

        await db.deleteOrganizationCascade(orgId);
        this.state.organizations = this.state.organizations.filter(o => o.id !== orgId);
        const nextOrgId = this.state.organizations[0]?.id || null;
        await this.switchOrganization(nextOrgId, false);
        this.showToast('Organizasyon silindi.', 'success');
    }

    /**
     * Katılımcı Tablosunu Filtreleyip Sıralayarak Render Eder
     */
    renderParticipantsTable() {
        const tbody = document.getElementById('participants-tbody');
        const emptyEl = document.getElementById('participants-empty');
        if (!tbody) return;

        // Kurum filtresini güncelle
        const instSelect = document.getElementById('filter-institution');
        const currentInst = instSelect.value;
        const institutions = [...new Set(this.state.participants.map(p => p.institution).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'tr-TR'));
        instSelect.innerHTML = '<option value="">Tüm Kurumlar</option>' + institutions.map(i => `<option value="${this.escapeHtml(i)}" ${i === currentInst ? 'selected' : ''}>${this.escapeHtml(i)}</option>`).join('');

        // Toplu masa atama seçicisini güncelle
        const bulkTableSel = document.getElementById('bulk-assign-table-select');
        bulkTableSel.innerHTML = '<option value="">Masaya Ata...</option>' + this.state.tables.map(t => `<option value="${t.id}">Masa ${this.escapeHtml(t.number)}</option>`).join('');

        // Filtre değerleri
        const search = document.getElementById('filter-search').value.toLocaleLowerCase('tr-TR');
        const filterInst = instSelect.value;
        const filterGroup = document.getElementById('filter-group').value;
        const filterStatus = document.getElementById('filter-status').value;
        const sortBy = document.getElementById('filter-sort').value;

        let list = this.state.participants.filter(p => {
            const fullStr = `${p.firstName} ${p.lastName} ${p.institution || ''} ${p.title || ''}`.toLocaleLowerCase('tr-TR');
            if (search && !fullStr.includes(search)) return false;
            if (filterInst && p.institution !== filterInst) return false;
            if (filterGroup && p.groupId !== filterGroup) return false;
            if (filterStatus === 'seated' && !p.tableId) return false;
            if (filterStatus === 'unseated' && p.tableId) return false;
            return true;
        });

        // Sıralama
        list.sort((a, b) => {
            if (sortBy === 'name-asc') return `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, 'tr-TR');
            if (sortBy === 'name-desc') return `${b.firstName} ${b.lastName}`.localeCompare(`${a.firstName} ${a.lastName}`, 'tr-TR');
            if (sortBy === 'inst-asc') return (a.institution || '').localeCompare(b.institution || '', 'tr-TR');
            if (sortBy === 'table-asc') {
                const ta = this.state.tables.find(t => t.id === a.tableId)?.number || 'ZZZ';
                const tb = this.state.tables.find(t => t.id === b.tableId)?.number || 'ZZZ';
                return ta.localeCompare(tb, 'tr-TR', { numeric: true });
            }
            return 0;
        });

        tbody.innerHTML = '';
        if (list.length === 0) {
            emptyEl.classList.remove('hidden');
            return;
        }
        emptyEl.classList.add('hidden');

        // Performans için DocumentFragment kullanımı (500-1000+ satır için)
        const frag = document.createDocumentFragment();
        for (const p of list) {
            const group = this.getGroupById(p.groupId);
            const table = this.state.tables.find(t => t.id === p.tableId);
            const tr = document.createElement('tr');

            const seatHtml = table
                ? `<span class="seat-badge">Masa ${this.escapeHtml(table.number)} / Koltuk ${p.seatNumber}</span>`
                : `<span class="seat-badge unseated">Yerleştirilmedi</span>`;

            tr.innerHTML = `
                <td><input type="checkbox" class="part-row-checkbox" value="${p.id}" ${this.state.selectedParticipantIds.has(p.id) ? 'checked' : ''}></td>
                <td><strong>${this.escapeHtml(p.firstName)} ${this.escapeHtml(p.lastName)}</strong></td>
                <td>
                    <div>${this.escapeHtml(p.institution || '-')}</div>
                    <div class="text-xs text-muted">${this.escapeHtml(p.title || '')}</div>
                </td>
                <td><span class="group-pill" style="background-color:${group?.color || '#475569'}">${this.escapeHtml(group?.name || '')}</span></td>
                <td>${seatHtml}</td>
                <td class="text-xs text-muted">
                    <div>${this.escapeHtml(p.phone || '')}</div>
                    <div>${this.escapeHtml(p.note || '')}</div>
                </td>
                <td>
                    <div class="action-group">
                        <button class="btn btn-outline btn-sm" data-act="edit">Düzenle</button>
                        <button class="btn btn-danger btn-sm" data-act="del">Sil</button>
                    </div>
                </td>
            `;

            tr.querySelector('.part-row-checkbox').addEventListener('change', (e) => {
                if (e.target.checked) this.state.selectedParticipantIds.add(p.id);
                else this.state.selectedParticipantIds.delete(p.id);
                this.updateBulkActionBar();
            });

            tr.querySelector('[data-act="edit"]').addEventListener('click', () => this.openParticipantModal(p));
            tr.querySelector('[data-act="del"]').addEventListener('click', async () => {
                const ok = await this.askConfirm('Katılımcıyı Sil', `${p.firstName} ${p.lastName} kaydını silmek istiyor musunuz?`);
                if (!ok) return;
                await db.delete('participants', p.id);
                this.state.participants = this.state.participants.filter(x => x.id !== p.id);
                await this.touchActiveOrg();
                this.renderParticipantsTable();
                seating.refresh();
                this.updateStats();
                this.showToast('Katılımcı silindi.', 'success');
            });

            frag.appendChild(tr);
        }
        tbody.appendChild(frag);
    }

    updateBulkActionBar() {
        const bar = document.getElementById('bulk-action-bar');
        const count = this.state.selectedParticipantIds.size;
        if (count > 0) {
            bar.classList.remove('hidden');
            document.getElementById('selected-count-text').textContent = `${count} katılımcı seçildi`;
        } else {
            bar.classList.add('hidden');
        }
    }

    openParticipantModal(p = null) {
        this.populateGroupSelects();
        document.getElementById('modal-participant-title').textContent = p ? 'Katılımcıyı Düzenle' : 'Yeni Katılımcı Ekle';
        document.getElementById('part-id').value = p ? p.id : '';
        document.getElementById('part-firstName').value = p ? p.firstName : '';
        document.getElementById('part-lastName').value = p ? p.lastName : '';
        document.getElementById('part-institution').value = p ? (p.institution || '') : '';
        document.getElementById('part-title').value = p ? (p.title || '') : '';
        document.getElementById('part-group').value = p ? p.groupId : (this.state.groups[0]?.id || 'grp-misafir');
        document.getElementById('part-phone').value = p ? (p.phone || '') : '';
        document.getElementById('part-note').value = p ? (p.note || '') : '';
        this.openModal('modal-participant');
    }

    async saveParticipantForm(e) {
        e.preventDefault();
        const id = document.getElementById('part-id').value;
        const existing = id ? this.state.participants.find(x => x.id === id) : null;

        const partData = {
            id: id || 'part-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
            orgId: this.state.activeOrgId,
            firstName: document.getElementById('part-firstName').value.trim(),
            lastName: document.getElementById('part-lastName').value.trim(),
            institution: document.getElementById('part-institution').value.trim(),
            title: document.getElementById('part-title').value.trim(),
            groupId: document.getElementById('part-group').value,
            phone: document.getElementById('part-phone').value.trim(),
            note: document.getElementById('part-note').value.trim(),
            tableId: existing ? existing.tableId : null,
            seatNumber: existing ? existing.seatNumber : null
        };

        await db.put('participants', partData);
        if (existing) {
            const idx = this.state.participants.findIndex(x => x.id === id);
            this.state.participants[idx] = partData;
        } else {
            this.state.participants.push(partData);
        }

        await this.touchActiveOrg();
        this.closeModals();
        this.renderParticipantsTable();
        seating.refresh();
        this.updateStats();
        this.showToast('Katılımcı kaydedildi.', 'success');
    }

    /**
     * Toplu Yapıştır İşlemi
     */
    async processBulkPaste() {
        const raw = document.getElementById('bulk-paste-textarea').value.trim();
        const defaultGroupId = document.getElementById('bulk-paste-default-group').value;
        if (!raw) return;

        const lines = raw.split(/\r?\n/).filter(l => l.trim() !== '');
        const newParticipants = [];

        for (const line of lines) {
            const sep = line.includes('\t') ? '\t' : ',';
            const cols = line.split(sep).map(c => c.trim());
            let firstName = cols[0] || '';
            let lastName = cols[1] || '';

            // Tek sütunda "Ad Soyad" girilmişse ayır
            if (firstName && !lastName && firstName.includes(' ')) {
                const parts = firstName.split(/\s+/);
                lastName = parts.pop();
                firstName = parts.join(' ');
            }

            if (!firstName || !lastName) continue;

            const institution = cols[2] || '';
            const title = cols[3] || '';
            const grpName = cols[4] || '';
            const matchedGrp = this.state.groups.find(g => g.name.toLocaleLowerCase('tr-TR') === grpName.toLocaleLowerCase('tr-TR'));

            newParticipants.push({
                id: 'part-' + Date.now() + '-' + Math.random().toString(36).substr(2, 5),
                orgId: this.state.activeOrgId,
                firstName,
                lastName,
                institution,
                title,
                groupId: matchedGrp ? matchedGrp.id : defaultGroupId,
                phone: '',
                note: '',
                tableId: null,
                seatNumber: null
            });
        }

        if (newParticipants.length === 0) {
            this.showToast('Geçerli Ad ve Soyad içeren satır bulunamadı.', 'error');
            return;
        }

        await db.putMany('participants', newParticipants);
        this.state.participants.push(...newParticipants);
        await this.touchActiveOrg();
        document.getElementById('bulk-paste-textarea').value = '';
        this.closeModals();
        this.renderParticipantsTable();
        seating.refresh();
        this.updateStats();
        this.showToast(`${newParticipants.length} katılımcı eklendi.`, 'success');
    }

    /**
     * Grup Seçicileri ve Grup Yönetim Modalı
     */
    populateGroupSelects() {
        const selects = ['part-group', 'bulk-paste-default-group'];
        const options = this.state.groups.map(g => `<option value="${g.id}">${this.escapeHtml(g.name)}</option>`).join('');
        selects.forEach(id => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = options;
        });

        const filterGrp = document.getElementById('filter-group');
        if (filterGrp) {
            const curr = filterGrp.value;
            filterGrp.innerHTML = '<option value="">Tüm Gruplar</option>' + this.state.groups.map(g => `<option value="${g.id}" ${g.id === curr ? 'selected' : ''}>${this.escapeHtml(g.name)}</option>`).join('');
        }
    }

    renderGroupsModal() {
        const container = document.getElementById('groups-list-container');
        container.innerHTML = '';
        for (const grp of this.state.groups) {
            const row = document.createElement('div');
            row.className = 'group-item-row';
            row.innerHTML = `
                <div class="flex-row gap-2">
                    <input type="color" value="${grp.color}" class="form-control-color" style="width:32px;height:32px;">
                    <strong>${this.escapeHtml(grp.name)}</strong>
                </div>
                <button class="btn btn-danger btn-sm">Sil</button>
            `;

            row.querySelector('input[type="color"]').addEventListener('change', async (e) => {
                grp.color = e.target.value;
                await db.put('groups', grp);
                this.renderParticipantsTable();
                seating.refresh();
            });

            row.querySelector('button').addEventListener('click', async () => {
                if (this.state.groups.length <= 1) {
                    return this.showToast('En az bir grup bulunmalıdır.', 'warning');
                }
                await db.delete('groups', grp.id);
                this.state.groups = this.state.groups.filter(g => g.id !== grp.id);
                this.renderGroupsModal();
                this.populateGroupSelects();
                this.renderParticipantsTable();
            });

            container.appendChild(row);
        }
    }

    /**
     * Hızlı Kişi ve Masa Sorgulama Ekranı
     */
    populateLookupTables() {
        const sel = document.getElementById('lookup-table-select');
        if (!sel) return;
        sel.innerHTML = '<option value="">Masa Seçiniz...</option>' +
            this.state.tables.map(t => `<option value="${t.id}">Masa ${this.escapeHtml(t.number)} (${t.capacity} Kişilik)</option>`).join('');
    }

    performPersonLookup(query) {
        const resultsEl = document.getElementById('lookup-person-results');
        const q = query.trim().toLocaleLowerCase('tr-TR');
        if (!q) {
            resultsEl.innerHTML = '';
            return;
        }

        const org = this.getActiveOrg();
        const matches = this.state.participants.filter(p =>
            `${p.firstName} ${p.lastName}`.toLocaleLowerCase('tr-TR').includes(q)
        );

        if (matches.length === 0) {
            resultsEl.innerHTML = '<div class="empty-state-sm">Eşleşen katılımcı bulunamadı.</div>';
            return;
        }

        resultsEl.innerHTML = matches.map(p => {
            const table = this.state.tables.find(t => t.id === p.tableId);
            const seatInfo = table
                ? `<div class="lookup-table-highlight">Masa ${this.escapeHtml(table.number)} • Koltuk ${p.seatNumber}</div>`
                : `<span class="seat-badge unseated">Henüz Masaya Yerleştirilmedi</span>`;

            return `
                <div class="lookup-result-card">
                    <div>
                        <strong style="font-size:1.1rem;">${this.escapeHtml(p.firstName)} ${this.escapeHtml(p.lastName)}</strong>
                        <div class="text-sm text-muted">${this.escapeHtml(p.institution || '')} ${p.title ? '• ' + this.escapeHtml(p.title) : ''}</div>
                        <div class="text-xs text-muted mt-1">Organizasyon: ${this.escapeHtml(org?.name || '')}</div>
                    </div>
                    <div>${seatInfo}</div>
                </div>
            `;
        }).join('');
    }

    performTableLookup(tableId) {
        const resultsEl = document.getElementById('lookup-table-results');
        if (!tableId) {
            resultsEl.innerHTML = '';
            return;
        }

        const table = this.state.tables.find(t => t.id === tableId);
        const occupants = this.state.participants
            .filter(p => p.tableId === tableId)
            .sort((a, b) => (a.seatNumber || 0) - (b.seatNumber || 0));

        if (occupants.length === 0) {
            resultsEl.innerHTML = `<div class="empty-state-sm">Masa ${this.escapeHtml(table?.number || '')} şu anda boş.</div>`;
            return;
        }

        resultsEl.innerHTML = `
            <h4 class="mb-2">Masa ${this.escapeHtml(table.number)} Katılımcıları (${occupants.length}/${table.capacity})</h4>
            ${occupants.map(p => {
                const grp = this.getGroupById(p.groupId);
                return `
                    <div class="lookup-result-card">
                        <div>
                            <strong>Koltuk ${p.seatNumber}: ${this.escapeHtml(p.firstName)} ${this.escapeHtml(p.lastName)}</strong>
                            <div class="text-xs text-muted">${this.escapeHtml(p.institution || '')} ${p.title ? '• ' + this.escapeHtml(p.title) : ''}</div>
                        </div>
                        <span class="group-pill" style="background-color:${grp?.color || '#475569'}">${this.escapeHtml(grp?.name || '')}</span>
                    </div>
                `;
            }).join('')}
        `;
    }

    /**
     * İsteğe Bağlı Örnek Organizasyon Oluşturucu
     */
    async createSampleOrganization() {
        const orgId = 'org-sample-' + Date.now();
        const now = new Date().toISOString();

        const sampleOrg = {
            id: orgId,
            name: '2026 Uluslararası Ekonomi ve Teknoloji Zirvesi',
            type: 'Protokol programı',
            venue: 'Cumhuriyet Kongre Merkezi - Ana Salon',
            date: '2026-12-20',
            time: '19:30',
            description: 'Örnek protokol ve gala yemeği oturma planı.',
            createdAt: now,
            updatedAt: now
        };

        const sampleZones = [
            { id: 'z-' + Date.now() + '1', orgId, type: 'Sahne', label: 'ANA SAHNE & KÜRSÜ', xRatio: 0.30, yRatio: 0.03, wRatio: 0.40, hRatio: 0.09 },
            { id: 'z-' + Date.now() + '2', orgId, type: 'Giriş', label: 'PROTOKOL GİRİŞİ', xRatio: 0.03, yRatio: 0.85, wRatio: 0.18, hRatio: 0.08 }
        ];

        const t1Id = 't-' + Date.now() + '1';
        const t2Id = 't-' + Date.now() + '2';
        const t3Id = 't-' + Date.now() + '3';

        const sampleTables = [
            { id: t1Id, orgId, number: 'Protokol-1', capacity: 8, type: 'protocol', color: '#991b1b', xRatio: 0.38, yRatio: 0.18, width: 220, height: 75, rotation: 0 },
            { id: t2Id, orgId, number: '1', capacity: 10, type: 'round', color: '#1e3a8a', xRatio: 0.18, yRatio: 0.42, width: 115, height: 115, rotation: 0 },
            { id: t3Id, orgId, number: '2', capacity: 10, type: 'round', color: '#1e3a8a', xRatio: 0.62, yRatio: 0.42, width: 115, height: 115, rotation: 0 }
        ];

        const sampleParticipants = [
            { id: 'p-' + Date.now() + '1', orgId, firstName: 'Mehmet', lastName: 'Kaya', institution: 'Ticaret Bakanlığı', title: 'Bakan Yardımcısı', groupId: 'grp-protokol', phone: '', note: '', tableId: t1Id, seatNumber: 4 },
            { id: 'p-' + Date.now() + '2', orgId, firstName: 'Zeynep', lastName: 'Arslan', institution: 'İzmir Valiliği', title: 'Vali Yardımcısı', groupId: 'grp-protokol', phone: '', note: '', tableId: t1Id, seatNumber: 5 },
            { id: 'p-' + Date.now() + '3', orgId, firstName: 'Ahmet', lastName: 'Yıldız', institution: 'Ege Sanayi Odası', title: 'Yönetim Kurulu Başkanı', groupId: 'grp-kurum', phone: '', note: '', tableId: t2Id, seatNumber: 1 },
            { id: 'p-' + Date.now() + '4', orgId, firstName: 'Elif', lastName: 'Çelik', institution: 'Anadolu Ajansı', title: 'Bölge Müdürü', groupId: 'grp-basin', phone: '', note: '', tableId: null, seatNumber: null },
            { id: 'p-' + Date.now() + '5', orgId, firstName: 'Can', lastName: 'Öztürk', institution: 'Teknopark A.Ş.', title: 'Genel Müdür', groupId: 'grp-misafir', phone: '', note: '', tableId: null, seatNumber: null }
        ];

        await db.put('organizations', sampleOrg);
        await db.putMany('zones', sampleZones);
        await db.putMany('tables', sampleTables);
        await db.putMany('participants', sampleParticipants);

        this.state.organizations.push(sampleOrg);
        await this.switchOrganization(orgId, false);
        this.showToast('Örnek organizasyon başarıyla oluşturuldu.', 'success');
    }

    /**
     * Modal ve Bildirim Yardımcıları
     */
    openModal(modalId) {
        document.getElementById('modal-backdrop').classList.remove('hidden');
        document.getElementById(modalId).classList.remove('hidden');
    }

    closeModals() {
        document.getElementById('modal-backdrop').classList.add('hidden');
        document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
    }

    askConfirm(title, message) {
        return new Promise((resolve) => {
            this.confirmResolver = resolve;
            document.getElementById('confirm-title').textContent = title;
            document.getElementById('confirm-message').textContent = message;
            this.openModal('modal-confirm');

            const yesBtn = document.getElementById('btn-confirm-yes');
            const clone = yesBtn.cloneNode(true);
            yesBtn.parentNode.replaceChild(clone, yesBtn);
            clone.addEventListener('click', () => this.closeConfirm(true));
        });
    }

    closeConfirm(result) {
        document.getElementById('modal-confirm').classList.add('hidden');
        document.getElementById('modal-backdrop').classList.add('hidden');
        if (this.confirmResolver) {
            this.confirmResolver(result);
            this.confirmResolver = null;
        }
    }

    showToast(message, type = 'info') {
        const container = document.getElementById('toast-container');
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.textContent = message;
        container.appendChild(toast);

        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transition = 'opacity 0.2s';
            setTimeout(() => toast.remove(), 250);
        }, 3200);
    }

    escapeHtml(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }
}

window.app = new OrganizaApp();
window.addEventListener('DOMContentLoaded', () => app.init());