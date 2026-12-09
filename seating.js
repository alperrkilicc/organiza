/**
 * ORGANİZA - Etkileşimli 2B Salon ve Masa Planlama Motoru
 */

class SeatingManager {
    constructor() {
        this.stageWidth = 1200;
        this.stageHeight = 800;
        this.zoom = 1;
        this.selectedElement = null; // { type: 'table'|'zone', id: string }
        this.mobileSelectedParticipantId = null;
        this.dragState = null;
    }

    /**
     * Etkinlikler ve dinleyicileri başlatır
     */
    init() {
        const container = document.getElementById('hall-canvas-container');
        const stage = document.getElementById('hall-stage');

        // Yakınlaştırma / Uzaklaştırma
        document.getElementById('btn-zoom-in').addEventListener('click', () => this.setZoom(this.zoom + 0.1));
        document.getElementById('btn-zoom-out').addEventListener('click', () => this.setZoom(this.zoom - 0.1));
        document.getElementById('btn-zoom-fit').addEventListener('click', () => this.fitToScreen());

        // Mobil katılımcı paneli aç/kapat
        document.getElementById('btn-toggle-sidebar-panel').addEventListener('click', () => {
            document.getElementById('seating-participants-panel').classList.toggle('hidden');
        });

        // Mobil atama iptali
        document.getElementById('btn-cancel-mobile-assign').addEventListener('click', () => {
            this.clearMobileAssignSelection();
        });

        // Denetçi kapatma
        document.getElementById('btn-close-inspector').addEventListener('click', () => {
            this.selectedElement = null;
            document.getElementById('seating-inspector').classList.add('hidden');
            this.renderStage();
        });

        // Arama filtresi
        document.getElementById('seating-search').addEventListener('input', () => {
            this.renderUnseatedList();
        });

        // Tuval boşluğuna tıklanınca seçimi kaldır
        stage.addEventListener('mousedown', (e) => {
            if (e.target === stage) {
                this.selectedElement = null;
                document.getElementById('seating-inspector').classList.add('hidden');
                this.renderStage();
            }
        });

        // Global sürükleme dinleyicileri (Mouse ve Touch)
        window.addEventListener('mousemove', (e) => this.handleDragMove(e));
        window.addEventListener('mouseup', () => this.handleDragEnd());
        window.addEventListener('touchmove', (e) => this.handleDragMove(e), { passive: false });
        window.addEventListener('touchend', () => this.handleDragEnd());

        // Pencere boyutu değiştiğinde oransal görünümü koru
        window.addEventListener('resize', () => {
            if (document.getElementById('view-seating').classList.contains('active')) {
                this.renderStage();
            }
        });
    }

    /**
     * Yakınlaştırma seviyesini ayarlar
     */
    setZoom(newZoom) {
        this.zoom = Math.max(0.35, Math.min(2.0, Number(newZoom.toFixed(2))));
        const stage = document.getElementById('hall-stage');
        stage.style.transform = `scale(${this.zoom})`;
        document.getElementById('zoom-level-text').textContent = `${Math.round(this.zoom * 100)}%`;
    }

    /**
     * Salon planını mevcut ekran boyutuna sığdırır
     */
    fitToScreen() {
        const container = document.getElementById('hall-canvas-container');
        if (!container) return;
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const scaleX = (rect.width - 40) / this.stageWidth;
        const scaleY = (rect.height - 40) / this.stageHeight;
        const fitZoom = Math.min(scaleX, scaleY, 1.2);
        this.setZoom(fitZoom);
    }

    /**
     * Tüm salon planını ve katılımcı listesini yeniler
     */
    refresh() {
        this.renderUnseatedList();
        this.renderStage();
        if (this.selectedElement) {
            this.renderInspector();
        }
    }

    /**
     * Yerleştirilmemiş katılımcı listesini çizer
     */
    renderUnseatedList() {
        const listEl = document.getElementById('unseated-list');
        const badgeEl = document.getElementById('unseated-badge');
        const query = (document.getElementById('seating-search')?.value || '').toLocaleLowerCase('tr-TR');

        const unseated = app.state.participants.filter(p => !p.tableId);
        badgeEl.textContent = unseated.length;

        const filtered = unseated.filter(p => {
            const full = `${p.firstName} ${p.lastName} ${p.institution || ''}`.toLocaleLowerCase('tr-TR');
            const grp = app.getGroupById(p.groupId)?.name.toLocaleLowerCase('tr-TR') || '';
            return full.includes(query) || grp.includes(query);
        });

        listEl.innerHTML = '';
        if (filtered.length === 0) {
            listEl.innerHTML = '<div class="text-xs text-muted p-2">Yerleştirilecek katılımcı bulunamadı.</div>';
            return;
        }

        for (const p of filtered) {
            const group = app.getGroupById(p.groupId);
            const card = document.createElement('div');
            card.className = 'draggable-person';
            if (this.mobileSelectedParticipantId === p.id) {
                card.classList.add('selected-for-assign');
            }
            card.style.borderLeftColor = group ? group.color : '#2563eb';
            card.draggable = true;

            card.innerHTML = `
                <div class="font-semibold">${app.escapeHtml(p.firstName)} ${app.escapeHtml(p.lastName)}</div>
                <div class="text-xs text-muted">${app.escapeHtml(p.institution || group?.name || '')}</div>
            `;

            // Masaüstü Sürükle-Bırak
            card.addEventListener('dragstart', (e) => {
                e.dataTransfer.setData('text/plain', p.id);
            });

            // Mobil / Tek Tıkla Seç ve Masaya Ata
            card.addEventListener('click', () => {
                this.selectParticipantForMobileAssign(p.id);
            });

            listEl.appendChild(card);
        }
    }

    /**
     * Dokunmatik veya tıklamalı yerleştirme için katılımcı seçer
     */
    selectParticipantForMobileAssign(participantId) {
        if (this.mobileSelectedParticipantId === participantId) {
            this.clearMobileAssignSelection();
            return;
        }
        const p = app.state.participants.find(x => x.id === participantId);
        if (!p) return;

        this.mobileSelectedParticipantId = participantId;
        const banner = document.getElementById('mobile-assign-banner');
        const text = document.getElementById('mobile-assign-text');
        text.innerHTML = `Yerleştirilecek kişi: <strong>${app.escapeHtml(p.firstName)} ${app.escapeHtml(p.lastName)}</strong> (Hedef masaya dokunun)`;
        banner.classList.remove('hidden');
        this.renderUnseatedList();
    }

    clearMobileAssignSelection() {
        this.mobileSelectedParticipantId = null;
        document.getElementById('mobile-assign-banner').classList.add('hidden');
        this.renderUnseatedList();
    }

    /**
     * 2B Salon tuvalindeki masaları ve alanları çizer
     */
    renderStage() {
        const stage = document.getElementById('hall-stage');
        stage.innerHTML = '';

        // 1. Salon Alanlarını Çiz (Sahne, Kürsü, Giriş vb.)
        for (const zone of app.state.zones) {
            const zEl = document.createElement('div');
            zEl.className = 'hall-zone';
            if (this.selectedElement?.type === 'zone' && this.selectedElement.id === zone.id) {
                zEl.classList.add('selected');
            }

            // Oransal koordinatları (0-1) piksele dönüştür
            const left = zone.xRatio * this.stageWidth;
            const top = zone.yRatio * this.stageHeight;
            const width = zone.wRatio * this.stageWidth;
            const height = zone.hRatio * this.stageHeight;

            zEl.style.left = `${left}px`;
            zEl.style.top = `${top}px`;
            zEl.style.width = `${width}px`;
            zEl.style.height = `${height}px`;
            zEl.textContent = zone.label;

            // Sürükleme başlat
            const startZoneDrag = (clientX, clientY) => {
                this.selectedElement = { type: 'zone', id: zone.id };
                this.dragState = {
                    type: 'zone',
                    id: zone.id,
                    startX: clientX,
                    startY: clientY,
                    origLeft: left,
                    origTop: top
                };
                this.renderInspector();
            };

            zEl.addEventListener('mousedown', (e) => {
                e.stopPropagation();
                startZoneDrag(e.clientX, e.clientY);
            });
            zEl.addEventListener('touchstart', (e) => {
                if (e.touches.length === 1) {
                    e.stopPropagation();
                    startZoneDrag(e.touches[0].clientX, e.touches[0].clientY);
                }
            }, { passive: true });

            stage.appendChild(zEl);
        }

        // 2. Masaları Çiz
        for (const table of app.state.tables) {
            const tEl = document.createElement('div');
            tEl.className = 'hall-table';
            if (this.selectedElement?.type === 'table' && this.selectedElement.id === table.id) {
                tEl.classList.add('selected');
            }

            const left = table.xRatio * this.stageWidth;
            const top = table.yRatio * this.stageHeight;
            const width = table.width || 110;
            const height = table.height || 110;

            tEl.style.left = `${left}px`;
            tEl.style.top = `${top}px`;
            tEl.style.width = `${width}px`;
            tEl.style.height = `${height}px`;
            tEl.style.transform = `rotate(${table.rotation || 0}deg)`;

            // Masadaki katılımcıları bul
            const seatedParts = app.state.participants.filter(p => p.tableId === table.id);

            const bodyEl = document.createElement('div');
            bodyEl.className = `table-body ${table.type || 'round'}`;
            bodyEl.style.backgroundColor = table.color || '#1e3a8a';
            bodyEl.innerHTML = `
                <span class="table-number-label">Masa ${app.escapeHtml(table.number)}</span>
                <span class="table-cap-label">${seatedParts.length} / ${table.capacity}</span>
            `;
            tEl.appendChild(bodyEl);

            // Koltukları hesapla ve yerleştir
            const seatCoords = this.calculateSeatPositions(table, width, height);
            seatCoords.forEach((pos, idx) => {
                const seatNum = idx + 1;
                const occupant = seatedParts.find(p => p.seatNumber === seatNum);
                const seatEl = document.createElement('div');
                seatEl.className = 'table-seat' + (occupant ? ' occupied' : '');
                seatEl.style.left = `${pos.x - 9}px`;
                seatEl.style.top = `${pos.y - 9}px`;
                seatEl.textContent = seatNum;

                if (occupant) {
                    const grp = app.getGroupById(occupant.groupId);
                    if (grp) seatEl.style.backgroundColor = grp.color;
                    seatEl.title = `Koltuk ${seatNum}: ${occupant.firstName} ${occupant.lastName}`;
                } else {
                    seatEl.title = `Koltuk ${seatNum}: Boş`;
                }

                // Koltuğa tıklama (Mobil atama veya koltuk detayı)
                seatEl.addEventListener('click', (e) => {
                    e.stopPropagation();
                    if (this.mobileSelectedParticipantId) {
                        this.assignParticipantToTable(this.mobileSelectedParticipantId, table.id, seatNum);
                    } else {
                        this.openTableSeatsModal(table.id);
                    }
                });

                tEl.appendChild(seatEl);
            });

            // Masa Sürükleme Başlatma
            const startTableDrag = (clientX, clientY) => {
                this.selectedElement = { type: 'table', id: table.id };
                this.dragState = {
                    type: 'table',
                    id: table.id,
                    startX: clientX,
                    startY: clientY,
                    origLeft: left,
                    origTop: top,
                    moved: false
                };
                this.renderInspector();
            };

            tEl.addEventListener('mousedown', (e) => {
                e.stopPropagation();
                startTableDrag(e.clientX, e.clientY);
            });

            tEl.addEventListener('touchstart', (e) => {
                if (e.touches.length === 1) {
                    e.stopPropagation();
                    startTableDrag(e.touches[0].clientX, e.touches[0].clientY);
                }
            }, { passive: true });

            // Masaya tıklama (Mobil seçim aktifse doğrudan masaya ata)
            tEl.addEventListener('click', (e) => {
                e.stopPropagation();
                if (this.mobileSelectedParticipantId) {
                    this.assignParticipantToTable(this.mobileSelectedParticipantId, table.id);
                }
            });

            // Çift tıklama ile koltuk listesi modalını aç
            tEl.addEventListener('dblclick', (e) => {
                e.stopPropagation();
                this.openTableSeatsModal(table.id);
            });

            // Masaüstü Drag & Drop ile Katılımcı Bırakma
            tEl.addEventListener('dragover', (e) => {
                e.preventDefault();
                tEl.classList.add('drag-over');
            });
            tEl.addEventListener('dragleave', () => {
                tEl.classList.remove('drag-over');
            });
            tEl.addEventListener('drop', (e) => {
                e.preventDefault();
                tEl.classList.remove('drag-over');
                const participantId = e.dataTransfer.getData('text/plain');
                if (participantId) {
                    this.assignParticipantToTable(participantId, table.id);
                }
            });

            stage.appendChild(tEl);
        }
    }

    /**
     * Masa tipine ve kapasitesine göre koltukların x, y merkez koordinatlarını hesaplar
     */
    calculateSeatPositions(table, w, h) {
        const cap = Math.max(1, parseInt(table.capacity, 10) || 1);
        const coords = [];
        const offset = 14;

        if (table.type === 'round') {
            const cx = w / 2;
            const cy = h / 2;
            const rx = (w / 2) + offset;
            const ry = (h / 2) + offset;

            for (let i = 0; i < cap; i++) {
                const angle = (2 * Math.PI * i) / cap - Math.PI / 2;
                coords.push({
                    x: cx + rx * Math.cos(angle),
                    y: cy + ry * Math.sin(angle)
                });
            }
        } else if (table.type === 'protocol') {
            // Protokol masasında koltuklar tek tarafta (sahneye dönük) veya ağırlıklı tek tarafta dizilir
            const step = w / (cap + 1);
            for (let i = 0; i < cap; i++) {
                coords.push({
                    x: step * (i + 1),
                    y: h + offset
                });
            }
        } else {
            // Kare, Dikdörtgen ve Özel masalar: 4 kenara dengeli dağıtım
            const perimeter = 2 * (w + h);
            const step = perimeter / cap;

            for (let i = 0; i < cap; i++) {
                let dist = i * step + (step / 2);
                if (dist < w) {
                    // Üst kenar
                    coords.push({ x: dist, y: -offset });
                } else if (dist < w + h) {
                    // Sağ kenar
                    coords.push({ x: w + offset, y: dist - w });
                } else if (dist < 2 * w + h) {
                    // Alt kenar
                    coords.push({ x: w - (dist - (w + h)), y: h + offset });
                } else {
                    // Sol kenar
                    coords.push({ x: -offset, y: h - (dist - (2 * w + h)) });
                }
            }
        }
        return coords;
    }

    /**
     * Sürükleme hareketi (requestAnimationFrame ile akıcı güncelleme)
     */
    handleDragMove(e) {
        if (!this.dragState) return;
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;

        const dx = (clientX - this.dragState.startX) / this.zoom;
        const dy = (clientY - this.dragState.startY) / this.zoom;

        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
            this.dragState.moved = true;
            if (e.cancelable) e.preventDefault();
        }

        const newLeft = Math.max(0, Math.min(this.stageWidth - 40, this.dragState.origLeft + dx));
        const newTop = Math.max(0, Math.min(this.stageHeight - 40, this.dragState.origTop + dy));

        if (this.dragState.type === 'table') {
            const table = app.state.tables.find(t => t.id === this.dragState.id);
            if (table) {
                table.xRatio = Number((newLeft / this.stageWidth).toFixed(4));
                table.yRatio = Number((newTop / this.stageHeight).toFixed(4));
                this.renderStage();
            }
        } else if (this.dragState.type === 'zone') {
            const zone = app.state.zones.find(z => z.id === this.dragState.id);
            if (zone) {
                zone.xRatio = Number((newLeft / this.stageWidth).toFixed(4));
                zone.yRatio = Number((newTop / this.stageHeight).toFixed(4));
                this.renderStage();
            }
        }
    }

    /**
     * Sürükleme bittiğinde IndexedDB'ye otomatik kaydeder
     */
    async handleDragEnd() {
        if (!this.dragState) return;
        const state = this.dragState;
        this.dragState = null;

        if (state.moved) {
            if (state.type === 'table') {
                const table = app.state.tables.find(t => t.id === state.id);
                if (table) await db.put('tables', table);
            } else if (state.type === 'zone') {
                const zone = app.state.zones.find(z => z.id === state.id);
                if (zone) await db.put('zones', zone);
            }
            await app.touchActiveOrg();
        }
    }

    /**
     * Sağ Denetçi Panelini (Masa veya Alan düzenleme) oluşturur
     */
    renderInspector() {
        const inspector = document.getElementById('seating-inspector');
        const titleEl = document.getElementById('inspector-title');
        const contentEl = document.getElementById('inspector-content');

        if (!this.selectedElement) {
            inspector.classList.add('hidden');
            return;
        }

        inspector.classList.remove('hidden');

        if (this.selectedElement.type === 'table') {
            const table = app.state.tables.find(t => t.id === this.selectedElement.id);
            if (!table) return;

            titleEl.textContent = `Masa ${table.number} Ayarları`;
            contentEl.innerHTML = `
                <div class="form-group">
                    <label>Masa Numarası / Adı</label>
                    <input type="text" id="insp-table-num" class="form-control form-control-sm" value="${app.escapeHtml(table.number)}">
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Kapasite</label>
                        <input type="number" id="insp-table-cap" class="form-control form-control-sm" min="1" max="50" value="${table.capacity}">
                    </div>
                    <div class="form-group">
                        <label>Renk</label>
                        <input type="color" id="insp-table-color" class="form-control-color w-full" value="${table.color || '#1e3a8a'}">
                    </div>
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Genişlik (px)</label>
                        <input type="number" id="insp-table-w" class="form-control form-control-sm" min="60" max="400" step="10" value="${table.width || 110}">
                    </div>
                    <div class="form-group">
                        <label>Yükseklik (px)</label>
                        <input type="number" id="insp-table-h" class="form-control form-control-sm" min="60" max="400" step="10" value="${table.height || 110}">
                    </div>
                </div>
                <div class="form-group">
                    <label>Döndürme Açısı (${table.rotation || 0}°)</label>
                    <input type="range" id="insp-table-rot" class="w-full" min="0" max="345" step="15" value="${table.rotation || 0}">
                </div>
                <div class="flex-col gap-2 mt-3" style="display:flex; flex-direction:column;">
                    <button class="btn btn-primary btn-sm w-full" id="insp-btn-seats">Koltukları ve Kişileri Yönet</button>
                    <button class="btn btn-secondary btn-sm w-full" id="insp-btn-duplicate">Masayı Kopyala</button>
                    <button class="btn btn-danger btn-sm w-full" id="insp-btn-delete">Masayı Sil</button>
                </div>
            `;

            const updateTable = async () => {
                const newNum = document.getElementById('insp-table-num').value.trim();
                const newCap = parseInt(document.getElementById('insp-table-cap').value, 10);
                if (!newNum || isNaN(newCap) || newCap < 1) {
                    app.showToast('Geçersiz masa numarası veya kapasite!', 'error');
                    return;
                }
                table.number = newNum;
                table.capacity = newCap;
                table.color = document.getElementById('insp-table-color').value;
                table.width = Math.max(60, parseInt(document.getElementById('insp-table-w').value, 10) || 110);
                table.height = Math.max(60, parseInt(document.getElementById('insp-table-h').value, 10) || 110);
                table.rotation = parseInt(document.getElementById('insp-table-rot').value, 10) || 0;

                await db.put('tables', table);
                await app.touchActiveOrg();
                this.renderStage();
                app.updateStats();
            };

            ['insp-table-num', 'insp-table-cap', 'insp-table-color', 'insp-table-w', 'insp-table-h', 'insp-table-rot'].forEach(id => {
                document.getElementById(id).addEventListener('change', updateTable);
            });

            document.getElementById('insp-btn-seats').addEventListener('click', () => this.openTableSeatsModal(table.id));
            document.getElementById('insp-btn-duplicate').addEventListener('click', () => this.duplicateTable(table));
            document.getElementById('insp-btn-delete').addEventListener('click', () => this.deleteTable(table.id));

        } else if (this.selectedElement.type === 'zone') {
            const zone = app.state.zones.find(z => z.id === this.selectedElement.id);
            if (!zone) return;

            titleEl.textContent = 'Salon Alanı Ayarları';
            contentEl.innerHTML = `
                <div class="form-group">
                    <label>Alan Etiketi</label>
                    <input type="text" id="insp-zone-label" class="form-control form-control-sm" value="${app.escapeHtml(zone.label)}">
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Genişlik (%)</label>
                        <input type="number" id="insp-zone-w" class="form-control form-control-sm" min="5" max="90" value="${Math.round(zone.wRatio * 100)}">
                    </div>
                    <div class="form-group">
                        <label>Yükseklik (%)</label>
                        <input type="number" id="insp-zone-h" class="form-control form-control-sm" min="5" max="90" value="${Math.round(zone.hRatio * 100)}">
                    </div>
                </div>
                <button class="btn btn-danger btn-sm w-full mt-3" id="insp-zone-delete">Alanı Sil</button>
            `;

            const updateZone = async () => {
                zone.label = document.getElementById('insp-zone-label').value.trim() || zone.type;
                zone.wRatio = Math.max(0.05, Math.min(0.9, (parseInt(document.getElementById('insp-zone-w').value, 10) || 15) / 100));
                zone.hRatio = Math.max(0.05, Math.min(0.9, (parseInt(document.getElementById('insp-zone-h').value, 10) || 10) / 100));
                await db.put('zones', zone);
                this.renderStage();
            };

            ['insp-zone-label', 'insp-zone-w', 'insp-zone-h'].forEach(id => {
                document.getElementById(id).addEventListener('change', updateZone);
            });

            document.getElementById('insp-zone-delete').addEventListener('click', async () => {
                await db.delete('zones', zone.id);
                app.state.zones = app.state.zones.filter(z => z.id !== zone.id);
                this.selectedElement = null;
                inspector.classList.add('hidden');
                this.renderStage();
                app.showToast('Salon alanı silindi.', 'success');
            });
        }
    }

    /**
     * Katılımcıyı masaya ve koltuğa atar
     */
    async assignParticipantToTable(participantId, tableId, preferredSeat = null) {
        const participant = app.state.participants.find(p => p.id === participantId);
        const table = app.state.tables.find(t => t.id === tableId);
        if (!participant || !table) return;

        const seatedInTable = app.state.participants.filter(p => p.tableId === tableId && p.id !== participantId);

        if (seatedInTable.length >= table.capacity) {
            app.showToast(`Masa ${table.number} kapasitesi (${table.capacity} kişi) tamamen dolu!`, 'error');
            return;
        }

        // Uygun koltuk numarasını bul
        const takenSeats = new Set(seatedInTable.map(p => p.seatNumber));
        let targetSeat = preferredSeat;

        if (!targetSeat || takenSeats.has(targetSeat) || targetSeat > table.capacity) {
            for (let s = 1; s <= table.capacity; s++) {
                if (!takenSeats.has(s)) {
                    targetSeat = s;
                    break;
                }
            }
        }

        participant.tableId = tableId;
        participant.seatNumber = targetSeat;

        await db.put('participants', participant);
        await app.touchActiveOrg();

        this.clearMobileAssignSelection();
        this.refresh();
        app.renderParticipantsTable();
        app.updateStats();
        app.showToast(`${participant.firstName} ${participant.lastName} -> Masa ${table.number} (Koltuk ${targetSeat})`, 'success');
    }

    /**
     * Katılımcıyı masadan çıkarır
     */
    async removeParticipantFromSeat(participantId) {
        const participant = app.state.participants.find(p => p.id === participantId);
        if (!participant) return;

        participant.tableId = null;
        participant.seatNumber = null;
        await db.put('participants', participant);
        await app.touchActiveOrg();

        this.refresh();
        app.renderParticipantsTable();
        app.updateStats();
    }

    /**
     * Masayı kopyalar
     */
    async duplicateTable(sourceTable) {
        const copy = {
            ...sourceTable,
            id: 'tbl-' + Date.now() + '-' + Math.random().toString(36).substr(2, 4),
            number: sourceTable.number + ' (Kopya)',
            xRatio: Math.min(0.85, sourceTable.xRatio + 0.05),
            yRatio: Math.min(0.85, sourceTable.yRatio + 0.05)
        };
        await db.put('tables', copy);
        app.state.tables.push(copy);
        this.selectedElement = { type: 'table', id: copy.id };
        this.refresh();
        app.updateStats();
        app.showToast('Masa kopyalandı.', 'success');
    }

    /**
     * Masayı siler ve içindeki katılımcıları boşa çıkarır
     */
    async deleteTable(tableId) {
        const confirmed = await app.askConfirm('Masayı Sil', 'Bu masayı silmek istediğinize emin misiniz? Masadaki katılımcılar yerleştirilmeyenler listesine dönecektir.');
        if (!confirmed) return;

        const affected = app.state.participants.filter(p => p.tableId === tableId);
        for (const p of affected) {
            p.tableId = null;
            p.seatNumber = null;
        }
        await db.putMany('participants', affected);
        await db.delete('tables', tableId);

        app.state.tables = app.state.tables.filter(t => t.id !== tableId);
        this.selectedElement = null;
        document.getElementById('seating-inspector').classList.add('hidden');
        this.refresh();
        app.renderParticipantsTable();
        app.updateStats();
        app.showToast('Masa silindi.', 'success');
    }

    /**
     * Masa koltuk detayları ve toplu taşıma modalını açar
     */
    openTableSeatsModal(tableId) {
        const table = app.state.tables.find(t => t.id === tableId);
        if (!table) return;

        document.getElementById('modal-seats-title').textContent = `Masa ${table.number} - Koltuk Düzeni (${table.capacity} Kişilik)`;
        const listEl = document.getElementById('table-seats-list');
        listEl.innerHTML = '';

        const seated = app.state.participants.filter(p => p.tableId === tableId);
        const unseated = app.state.participants.filter(p => !p.tableId);

        for (let s = 1; s <= table.capacity; s++) {
            const occupant = seated.find(p => p.seatNumber === s);
            const row = document.createElement('div');
            row.className = 'seat-row-item';

            if (occupant) {
                const grp = app.getGroupById(occupant.groupId);
                row.innerHTML = `
                    <div>
                        <strong>Koltuk ${s}:</strong> ${app.escapeHtml(occupant.firstName)} ${app.escapeHtml(occupant.lastName)}
                        <span class="text-xs text-muted">(${app.escapeHtml(grp?.name || '')})</span>
                    </div>
                    <button class="btn btn-danger btn-sm" data-remove-id="${occupant.id}">Çıkar</button>
                `;
                row.querySelector('button').addEventListener('click', async () => {
                    await this.removeParticipantFromSeat(occupant.id);
                    this.openTableSeatsModal(tableId);
                });
            } else {
                const optionsHtml = unseated.map(u => `<option value="${u.id}">${app.escapeHtml(u.firstName)} ${app.escapeHtml(u.lastName)}</option>`).join('');
                row.innerHTML = `
                    <div class="flex-row gap-2 w-full">
                        <strong style="min-width:75px;">Koltuk ${s}:</strong>
                        <select class="form-control form-control-sm">
                            <option value="">-- Boş Koltuk (Kişi Seç) --</option>
                            ${optionsHtml}
                        </select>
                        <button class="btn btn-primary btn-sm">Ata</button>
                    </div>
                `;
                const selectEl = row.querySelector('select');
                row.querySelector('button').addEventListener('click', async () => {
                    if (selectEl.value) {
                        await this.assignParticipantToTable(selectEl.value, tableId, s);
                        this.openTableSeatsModal(tableId);
                    }
                });
            }
            listEl.appendChild(row);
        }

        // Topluca başka masaya taşıma seçicisi
        const targetSelect = document.getElementById('move-all-target-table');
        targetSelect.innerHTML = '<option value="">Hedef Masa Seçin...</option>';
        app.state.tables.filter(t => t.id !== tableId).forEach(t => {
            const count = app.state.participants.filter(p => p.tableId === t.id).length;
            targetSelect.innerHTML += `<option value="${t.id}">Masa ${app.escapeHtml(t.number)} (${count}/${t.capacity} Dolu)</option>`;
        });

        const moveBtn = document.getElementById('btn-move-all-seats');
        const newMoveBtn = moveBtn.cloneNode(true);
        moveBtn.parentNode.replaceChild(newMoveBtn, moveBtn);

        newMoveBtn.addEventListener('click', async () => {
            const targetId = targetSelect.value;
            if (!targetId) return;
            const targetTable = app.state.tables.find(t => t.id === targetId);
            const targetOccupants = app.state.participants.filter(p => p.tableId === targetId);
            const freeSpace = targetTable.capacity - targetOccupants.length;

            if (seated.length === 0) {
                app.showToast('Bu masada taşınacak katılımcı yok.', 'warning');
                return;
            }
            if (freeSpace < seated.length) {
                app.showToast(`Hedef masada yeterli boş yer yok! (Gereken: ${seated.length}, Boş: ${freeSpace})`, 'error');
                return;
            }

            const taken = new Set(targetOccupants.map(p => p.seatNumber));
            let nextSeat = 1;
            for (const p of seated) {
                while (taken.has(nextSeat)) nextSeat++;
                p.tableId = targetId;
                p.seatNumber = nextSeat;
                taken.add(nextSeat);
            }

            await db.putMany('participants', seated);
            await app.touchActiveOrg();
            app.closeModals();
            this.refresh();
            app.renderParticipantsTable();
            app.showToast(`${seated.length} kişi Masa ${targetTable.number} üzerine taşındı.`, 'success');
        });

        app.openModal('modal-table-seats');
    }

    /**
     * Akıllı Otomatik Yerleştirme Algoritması
     * Mevcut yerleşimleri bozmaz, grupları bir arada tutmaya çalışır ve protokol masalarına öncelik verir.
     */
    async executeAutoSeating(protocolTableIds = []) {
        const unseated = app.state.participants.filter(p => !p.tableId);
        if (unseated.length === 0) {
            app.showToast('Yerleştirilmemiş katılımcı bulunmuyor.', 'warning');
            return;
        }
        if (app.state.tables.length === 0) {
            app.showToast('Salonda hiç masa bulunmuyor. Önce masa ekleyin.', 'error');
            return;
        }

        // Her masanın mevcut boş koltuklarını haritala
        const tableMap = new Map();
        for (const t of app.state.tables) {
            const occupants = app.state.participants.filter(p => p.tableId === t.id);
            const taken = new Set(occupants.map(p => p.seatNumber));
            const freeSeats = [];
            for (let s = 1; s <= t.capacity; s++) {
                if (!taken.has(s)) freeSeats.push(s);
            }
            tableMap.set(t.id, { table: t, freeSeats });
        }

        const updatedParticipants = [];

        // 1. Önce Protokol grubunu seçilen özel protokol masalarına yerleştir
        const protocolMembers = unseated.filter(p => p.groupId === 'grp-protokol');
        const otherMembers = unseated.filter(p => p.groupId !== 'grp-protokol');

        if (protocolTableIds.length > 0 && protocolMembers.length > 0) {
            for (const p of protocolMembers) {
                for (const ptId of protocolTableIds) {
                    const slot = tableMap.get(ptId);
                    if (slot && slot.freeSeats.length > 0) {
                        p.tableId = ptId;
                        p.seatNumber = slot.freeSeats.shift();
                        updatedParticipants.push(p);
                        break;
                    }
                }
            }
        }

        // Kalan yerleştirilmemişleri gruplara göre kümeler haline getir
        const remaining = [...protocolMembers.filter(p => !p.tableId), ...otherMembers];
        const byGroup = {};
        for (const p of remaining) {
            const g = p.groupId || 'grp-diger';
            if (!byGroup[g]) byGroup[g] = [];
            byGroup[g].push(p);
        }

        // Grup kümelerini boş koltuğu en uygun masalara blok olarak yerleştir
        for (const groupId of Object.keys(byGroup)) {
            const members = byGroup[groupId];
            for (const p of members) {
                // Önce aynı gruptan kişilerin oturduğu ve boş yeri olan bir masa ara
                let chosenSlot = null;
                for (const [, slot] of tableMap) {
                    if (slot.freeSeats.length > 0) {
                        const hasSameGroup = app.state.participants.some(
                            existing => existing.tableId === slot.table.id && existing.groupId === groupId
                        );
                        if (hasSameGroup) {
                            chosenSlot = slot;
                            break;
                        }
                    }
                }

                // Bulunamazsa boş yeri olan ilk masayı seç
                if (!chosenSlot) {
                    for (const [, slot] of tableMap) {
                        if (slot.freeSeats.length > 0) {
                            chosenSlot = slot;
                            break;
                        }
                    }
                }

                if (chosenSlot) {
                    p.tableId = chosenSlot.table.id;
                    p.seatNumber = chosenSlot.freeSeats.shift();
                    updatedParticipants.push(p);
                }
            }
        }

        if (updatedParticipants.length > 0) {
            await db.putMany('participants', updatedParticipants);
            await app.touchActiveOrg();
            this.refresh();
            app.renderParticipantsTable();
            app.updateStats();
            app.showToast(`${updatedParticipants.length} katılımcı otomatik olarak yerleştirildi.`, 'success');
        } else {
            app.showToast('Masalarda yeterli boş kapasite bulunamadı.', 'warning');
        }
    }
}

window.seating = new SeatingManager();