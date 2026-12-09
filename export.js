/**
 * ORGANİZA - Raporlama, PDF/Yazdırma ve Excel (CSV/XLS) İçe/Dışa Aktarım Modülü
 * Tamamen yerel tarayıcı API'leri kullanır, harici CDN gerektirmez.
 */

class ExportImportManager {
    constructor() {
        this.parsedRows = [];
        this.headers = [];
        this.mappedParticipants = [];
    }

    init() {
        const fileInput = document.getElementById('excel-file-input');
        if (fileInput) {
            fileInput.addEventListener('change', (e) => this.handleFileSelect(e));
        }

        const confirmBtn = document.getElementById('btn-confirm-excel-import');
        if (confirmBtn) {
            confirmBtn.addEventListener('click', () => this.confirmImport());
        }
    }

    /**
     * Yüklenen Excel/CSV dosyasını okur ve sütunları çözümler
     */
    async handleFileSelect(event) {
        const file = event.target.files[0];
        if (!file) return;

        try {
            const ext = file.name.split('.').pop().toLowerCase();
            let rows = [];

            if (ext === 'csv' || ext === 'txt') {
                const text = await this.readTextFileWithEncoding(file);
                rows = this.parseCSV(text);
            } else if (ext === 'xls' || ext === 'xlsx') {
                // Önce HTML/XML tabanlı XLS veya ZIP tabanlı XLSX kontrolü
                const buffer = await file.arrayBuffer();
                const uint8 = new Uint8Array(buffer);

                // ZIP imzası (PK\x03\x04) varsa gerçek XLSX dosyasıdır
                if (uint8[0] === 0x50 && uint8[1] === 0x4B) {
                    rows = await this.parseNativeXLSX(buffer);
                } else {
                    const text = await this.readTextFileWithEncoding(file);
                    if (text.includes('<table') || text.includes('<Row')) {
                        rows = this.parseHTMLorXMLTable(text);
                    } else {
                        rows = this.parseCSV(text);
                    }
                }
            }

            if (!rows || rows.length < 2) {
                app.showToast('Dosyada geçerli başlık ve veri satırı bulunamadı.', 'error');
                return;
            }

            this.headers = rows[0].map((h, i) => (h || `Sütun ${i + 1}`).toString().trim());
            this.parsedRows = rows.slice(1).filter(r => r.some(cell => cell && cell.toString().trim() !== ''));

            this.renderColumnMapper();
        } catch (err) {
            console.error(err);
            app.showToast('Dosya okunurken hata oluştu: ' + err.message, 'error');
        }
    }

    /**
     * Türkçe karakterleri (UTF-8 / Windows-1254) bozmadan metin okur
     */
    async readTextFileWithEncoding(file) {
        const buffer = await file.arrayBuffer();
        const utf8Decoder = new TextDecoder('utf-8', { fatal: false });
        let text = utf8Decoder.decode(buffer);
        // Eğer bozuk karakter () varsa Windows-1254 (Türkçe ANSI) ile tekrar dene
        if (text.includes('\uFFFD')) {
            const trDecoder = new TextDecoder('windows-1254');
            text = trDecoder.decode(buffer);
        }
        return text;
    }

    /**
     * CSV ve Noktalı Virgüllü metinleri ayrıştırır
     */
    parseCSV(text) {
        const lines = text.split(/\r?\n/).filter(l => l.trim() !== '');
        if (lines.length === 0) return [];

        // Ayırıcıyı otomatik algıla (; veya , veya \t)
        const firstLine = lines[0];
        const delimiter = firstLine.includes(';') ? ';' : (firstLine.includes('\t') ? '\t' : ',');

        return lines.map(line => {
            const result = [];
            let current = '';
            let inQuotes = false;

            for (let i = 0; i < line.length; i++) {
                const char = line[i];
                if (char === '"') {
                    inQuotes = !inQuotes;
                } else if (char === delimiter && !inQuotes) {
                    result.push(current.trim());
                    current = '';
                } else {
                    current += char;
                }
            }
            result.push(current.trim());
            return result;
        });
    }

    /**
     * HTML tablosu veya Excel XML formatındaki dosyaları ayrıştırır
     */
    parseHTMLorXMLTable(text) {
        const parser = new DOMParser();
        const doc = parser.parseFromString(text, 'text/html');
        const trs = Array.from(doc.querySelectorAll('tr'));
        if (trs.length > 0) {
            return trs.map(tr => Array.from(tr.querySelectorAll('th, td')).map(td => td.textContent.trim()));
        }
        return [];
    }

    /**
     * Harici kütüphane gerektirmeden yerel tarayıcı DecompressionStream API ile .xlsx (OpenXML) okur
     */
    async parseNativeXLSX(arrayBuffer) {
        const entries = await this.unzipEntries(new Uint8Array(arrayBuffer));
        const sharedStringsXml = entries['xl/sharedStrings.xml'];
        const sheet1Xml = entries['xl/worksheets/sheet1.xml'];

        if (!sheet1Xml) {
            throw new Error('XLSX çalışma sayfası bulunamadı. Lütfen dosyayı CSV (UTF-8) olarak kaydedip deneyin.');
        }

        const parser = new DOMParser();
        const sharedStrings = [];
        if (sharedStringsXml) {
            const ssDoc = parser.parseFromString(sharedStringsXml, 'application/xml');
            const siList = ssDoc.querySelectorAll('si');
            siList.forEach(si => {
                sharedStrings.push(si.textContent || '');
            });
        }

        const sheetDoc = parser.parseFromString(sheet1Xml, 'application/xml');
        const rowNodes = sheetDoc.querySelectorAll('sheetData > row');
        const rows = [];

        rowNodes.forEach(rowNode => {
            const rowArr = [];
            const cells = rowNode.querySelectorAll('c');
            cells.forEach(cell => {
                const ref = cell.getAttribute('r') || '';
                const colLetters = ref.replace(/[0-9]/g, '');
                const colIndex = this.colLettersToIndex(colLetters);
                const type = cell.getAttribute('t');
                const vNode = cell.querySelector('v');
                const isNode = cell.querySelector('is');

                let val = '';
                if (type === 's' && vNode) {
                    val = sharedStrings[parseInt(vNode.textContent, 10)] || '';
                } else if (type === 'inlineStr' && isNode) {
                    val = isNode.textContent || '';
                } else if (vNode) {
                    val = vNode.textContent || '';
                }
                rowArr[colIndex] = val.trim();
            });
            rows.push(rowArr);
        });

        return rows;
    }

    colLettersToIndex(letters) {
        let index = 0;
        for (let i = 0; i < letters.length; i++) {
            index = index * 26 + (letters.charCodeAt(i) - 64);
        }
        return Math.max(0, index - 1);
    }

    /**
     * ZIP (XLSX) içerisindeki XML dosyalarını yerel DecompressionStream ile çıkarır
     */
    async unzipEntries(uint8) {
        const view = new DataView(uint8.buffer);
        let offset = 0;
        const files = {};
        const decoder = new TextDecoder('utf-8');

        while (offset + 30 < uint8.length) {
            const sig = view.getUint32(offset, true);
            if (sig !== 0x04034b50) break;

            const compression = view.getUint16(offset + 8, true);
            const compSize = view.getUint32(offset + 18, true);
            const fileNameLen = view.getUint16(offset + 26, true);
            const extraLen = view.getUint16(offset + 28, true);

            const fileName = decoder.decode(uint8.slice(offset + 30, offset + 30 + fileNameLen));
            const dataStart = offset + 30 + fileNameLen + extraLen;
            const compData = uint8.slice(dataStart, dataStart + compSize);

            if (fileName.endsWith('.xml')) {
                if (compression === 0) {
                    files[fileName] = decoder.decode(compData);
                } else if (compression === 8 && typeof DecompressionStream !== 'undefined') {
                    try {
                        const ds = new DecompressionStream('deflate-raw');
                        const writer = ds.writable.getWriter();
                        writer.write(compData);
                        writer.close();
                        const resp = new Response(ds.readable);
                        files[fileName] = await resp.text();
                    } catch (e) {
                        // Sıkıştırma akışı hatası durumunda atla
                    }
                }
            }
            offset = dataStart + compSize;
        }
        return files;
    }

    /**
     * Sütun eşleştirme arayüzünü oluşturur
     */
    renderColumnMapper() {
        const area = document.getElementById('excel-mapping-area');
        const grid = document.getElementById('excel-mapping-grid');
        area.classList.remove('hidden');

        const fields = [
            { key: 'firstName', label: 'Ad *', keywords: ['ad', 'isim', 'name', 'adı'] },
            { key: 'lastName', label: 'Soyad *', keywords: ['soyad', 'soyadı', 'surname'] },
            { key: 'fullName', label: 'Ad Soyad (Tek Sütunsa)', keywords: ['ad soyad', 'adı soyadı', 'katılımcı'] },
            { key: 'institution', label: 'Kurum', keywords: ['kurum', 'şirket', 'firma', 'kuruluş'] },
            { key: 'title', label: 'Unvan', keywords: ['unvan', 'ünvan', 'görev', 'pozisyon'] },
            { key: 'group', label: 'Grup', keywords: ['grup', 'kategori', 'tür'] },
            { key: 'phone', label: 'Telefon', keywords: ['telefon', 'tel', 'gsm', 'cep'] },
            { key: 'note', label: 'Not', keywords: ['not', 'açıklama'] }
        ];

        grid.innerHTML = '';
        fields.forEach(f => {
            // Otomatik sütun tahmini
            let matchedIdx = -1;
            this.headers.forEach((h, idx) => {
                const lower = h.toLocaleLowerCase('tr-TR');
                if (f.keywords.some(k => lower === k || lower.includes(k))) {
                    if (matchedIdx === -1) matchedIdx = idx;
                }
            });

            const options = this.headers.map((h, idx) =>
                `<option value="${idx}" ${idx === matchedIdx ? 'selected' : ''}>${app.escapeHtml(h)}</option>`
            ).join('');

            const div = document.createElement('div');
            div.className = 'form-group mb-0';
            div.innerHTML = `
                <label class="text-xs">${f.label}</label>
                <select class="form-control form-control-sm excel-map-select" data-field="${f.key}">
                    <option value="-1">-- Eşleştirme Yok --</option>
                    ${options}
                </select>
            `;
            grid.appendChild(div);
        });

        grid.querySelectorAll('select').forEach(sel => {
            sel.addEventListener('change', () => this.generateImportPreview());
        });

        this.generateImportPreview();
    }

    /**
     * Eşleştirme sonuçlarını doğrular, mükerrer ve hatalı satırları işaretler
     */
    generateImportPreview() {
        const mapping = {};
        document.querySelectorAll('.excel-map-select').forEach(sel => {
            mapping[sel.dataset.field] = parseInt(sel.value, 10);
        });

        const existingNames = new Set(
            app.state.participants.map(p => `${p.firstName} ${p.lastName}`.toLocaleLowerCase('tr-TR').trim())
        );
        const batchNames = new Set();

        this.mappedParticipants = [];
        let validCount = 0;
        let duplicateCount = 0;
        let errorCount = 0;

        const thead = document.querySelector('#excel-preview-table thead');
        const tbody = document.querySelector('#excel-preview-table tbody');
        thead.innerHTML = '<tr><th>Durum</th><th>Ad</th><th>Soyad</th><th>Kurum</th><th>Unvan</th><th>Grup</th></tr>';
        tbody.innerHTML = '';

        this.parsedRows.forEach((row) => {
            let firstName = mapping.firstName >= 0 ? (row[mapping.firstName] || '').trim() : '';
            let lastName = mapping.lastName >= 0 ? (row[mapping.lastName] || '').trim() : '';

            if (!firstName && !lastName && mapping.fullName >= 0) {
                const parts = (row[mapping.fullName] || '').trim().split(/\s+/);
                if (parts.length > 1) {
                    lastName = parts.pop();
                    firstName = parts.join(' ');
                } else {
                    firstName = parts[0] || '';
                }
            }

            const institution = mapping.institution >= 0 ? (row[mapping.institution] || '').trim() : '';
            const title = mapping.title >= 0 ? (row[mapping.title] || '').trim() : '';
            const groupName = mapping.group >= 0 ? (row[mapping.group] || '').trim() : '';
            const phone = mapping.phone >= 0 ? (row[mapping.phone] || '').trim() : '';
            const note = mapping.note >= 0 ? (row[mapping.note] || '').trim() : '';

            const fullKey = `${firstName} ${lastName}`.toLocaleLowerCase('tr-TR').trim();
            let status = 'valid';
            let statusLabel = '<span style="color:var(--success);font-weight:600;">Geçerli</span>';

            if (!firstName || !lastName) {
                status = 'error';
                statusLabel = '<span style="color:var(--danger);font-weight:600;">Hatalı (Ad/Soyad Eksik)</span>';
                errorCount++;
            } else if (existingNames.has(fullKey) || batchNames.has(fullKey)) {
                status = 'duplicate';
                statusLabel = '<span style="color:var(--warning);font-weight:600;">Mükerrer Kayıt</span>';
                duplicateCount++;
            } else {
                validCount++;
                batchNames.add(fullKey);
            }

            // Grup eşleştirme
            let matchedGroup = app.state.groups.find(g => g.name.toLocaleLowerCase('tr-TR') === groupName.toLocaleLowerCase('tr-TR'));
            if (!matchedGroup) matchedGroup = app.state.groups.find(g => g.id === 'grp-misafir') || app.state.groups[0];

            if (status === 'valid') {
                this.mappedParticipants.push({
                    id: 'part-' + Date.now() + '-' + Math.random().toString(36).substr(2, 5),
                    orgId: app.state.activeOrgId,
                    firstName,
                    lastName,
                    institution,
                    title,
                    groupId: matchedGroup ? matchedGroup.id : 'grp-diger',
                    phone,
                    note,
                    tableId: null,
                    seatNumber: null
                });
            }

            const tr = document.createElement('tr');
            if (status === 'error') tr.style.backgroundColor = '#fee2e2';
            if (status === 'duplicate') tr.style.backgroundColor = '#ffedd5';

            tr.innerHTML = `
                <td>${statusLabel}</td>
                <td>${app.escapeHtml(firstName)}</td>
                <td>${app.escapeHtml(lastName)}</td>
                <td>${app.escapeHtml(institution)}</td>
                <td>${app.escapeHtml(title)}</td>
                <td>${app.escapeHtml(matchedGroup?.name || '')}</td>
            `;
            tbody.appendChild(tr);
        });

        document.getElementById('excel-validation-summary').innerHTML = `
            Toplam Satır: <strong>${this.parsedRows.length}</strong> | 
            Aktarılacak Geçerli: <strong style="color:var(--success)">${validCount}</strong> | 
            Mükerrer (Atlanacak): <strong style="color:var(--warning)">${duplicateCount}</strong> | 
            Hatalı (Atlanacak): <strong style="color:var(--danger)">${errorCount}</strong>
        `;

        const confirmBtn = document.getElementById('btn-confirm-excel-import');
        if (validCount > 0) {
            confirmBtn.classList.remove('hidden');
        } else {
            confirmBtn.classList.add('hidden');
        }
    }

    /**
     * Doğrulanmış katılımcıları veritabanına kaydeder
     */
    async confirmImport() {
        if (this.mappedParticipants.length === 0) return;

        await db.putMany('participants', this.mappedParticipants);
        app.state.participants.push(...this.mappedParticipants);
        await app.touchActiveOrg();

        app.closeModals();
        app.renderParticipantsTable();
        seating.refresh();
        app.updateStats();
        app.showToast(`${this.mappedParticipants.length} katılımcı başarıyla içe aktarıldı.`, 'success');
    }

    /**
     * Rapor verilerini hazırlar ve PDF (Yazdır) veya Excel (.xls) olarak dışa aktarır
     */
    exportReport(reportType, format) {
        const org = app.getActiveOrg();
        if (!org) {
            app.showToast('Rapor almak için önce bir organizasyon seçin.', 'warning');
            return;
        }

        let title = '';
        let headers = [];
        let rows = [];

        const participants = app.state.participants;
        const tables = app.state.tables;

        if (reportType === 'alphabetical') {
            title = 'Alfabetik Katılımcı Listesi';
            headers = ['Sıra', 'Ad Soyad', 'Kurum', 'Unvan', 'Grup', 'Masa', 'Koltuk'];
            const sorted = [...participants].sort((a, b) =>
                `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, 'tr-TR')
            );
            sorted.forEach((p, idx) => {
                const t = tables.find(x => x.id === p.tableId);
                const g = app.getGroupById(p.groupId);
                rows.push([
                    idx + 1,
                    `${p.firstName} ${p.lastName}`,
                    p.institution || '-',
                    p.title || '-',
                    g ? g.name : '-',
                    t ? `Masa ${t.number}` : 'Yerleştirilmedi',
                    p.seatNumber || '-'
                ]);
            });
        } else if (reportType === 'table-based') {
            title = 'Masa Bazlı Katılımcı Listesi';
            headers = ['Masa No', 'Koltuk No', 'Ad Soyad', 'Kurum', 'Unvan', 'Grup'];
            const sortedTables = [...tables].sort((a, b) => a.number.localeCompare(b.number, 'tr-TR', { numeric: true }));
            sortedTables.forEach(t => {
                const seated = participants
                    .filter(p => p.tableId === t.id)
                    .sort((a, b) => (a.seatNumber || 0) - (b.seatNumber || 0));
                if (seated.length === 0) {
                    rows.push([`Masa ${t.number}`, '-', '(Boş Masa)', '-', '-', '-']);
                } else {
                    seated.forEach(p => {
                        const g = app.getGroupById(p.groupId);
                        rows.push([
                            `Masa ${t.number}`,
                            p.seatNumber || '-',
                            `${p.firstName} ${p.lastName}`,
                            p.institution || '-',
                            p.title || '-',
                            g ? g.name : '-'
                        ]);
                    });
                }
            });
        } else if (reportType === 'protocol') {
            title = 'Protokol Katılımcı Listesi';
            headers = ['Sıra', 'Ad Soyad', 'Kurum', 'Unvan', 'Masa', 'Koltuk'];
            const proto = participants
                .filter(p => p.groupId === 'grp-protokol')
                .sort((a, b) => `${a.firstName} ${a.lastName}`.localeCompare(`${b.firstName} ${b.lastName}`, 'tr-TR'));
            proto.forEach((p, idx) => {
                const t = tables.find(x => x.id === p.tableId);
                rows.push([
                    idx + 1,
                    `${p.firstName} ${p.lastName}`,
                    p.institution || '-',
                    p.title || '-',
                    t ? `Masa ${t.number}` : 'Yerleştirilmedi',
                    p.seatNumber || '-'
                ]);
            });
        } else if (reportType === 'unseated') {
            title = 'Yerleştirilmeyen Katılımcılar Listesi';
            headers = ['Sıra', 'Ad Soyad', 'Kurum', 'Unvan', 'Grup', 'Telefon'];
            const unseated = participants.filter(p => !p.tableId);
            unseated.forEach((p, idx) => {
                const g = app.getGroupById(p.groupId);
                rows.push([
                    idx + 1,
                    `${p.firstName} ${p.lastName}`,
                    p.institution || '-',
                    p.title || '-',
                    g ? g.name : '-',
                    p.phone || '-'
                ]);
            });
        } else if (reportType === 'capacity') {
            title = 'Masa Kapasite ve Doluluk Raporu';
            headers = ['Masa No', 'Masa Türü', 'Toplam Kapasite', 'Dolu Koltuk', 'Boş Koltuk', 'Doluluk Oranı'];
            tables.forEach(t => {
                const count = participants.filter(p => p.tableId === t.id).length;
                const free = Math.max(0, t.capacity - count);
                const pct = t.capacity > 0 ? Math.round((count / t.capacity) * 100) : 0;
                rows.push([`Masa ${t.number}`, t.type, t.capacity, count, free, `%${pct}`]);
            });
        }

        if (format === 'excel') {
            this.downloadExcelHTML(org, title, headers, rows);
        } else {
            this.openPrintWindow(org, title, headers, rows);
        }
    }

    /**
     * UTF-8 Türkçe karakter destekli, Excel'de doğrudan açılıp düzenlenebilen .xls dosyası indirir
     */
    downloadExcelHTML(org, title, headers, rows) {
        let html = `
            <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
            <head><meta charset="UTF-8"></head>
            <body>
            <table border="1">
                <tr><th colspan="${headers.length}" style="font-size:14pt;background:#0f172a;color:#ffffff;">${app.escapeHtml(org.name)} - ${app.escapeHtml(title)}</th></tr>
                <tr><td colspan="${headers.length}">Tarih: ${org.date} ${org.time} | Mekân: ${app.escapeHtml(org.venue)}</td></tr>
                <tr>${headers.map(h => `<th style="background:#e2e8f0;font-weight:bold;">${app.escapeHtml(h)}</th>`).join('')}</tr>
                ${rows.map(r => `<tr>${r.map(c => `<td>${app.escapeHtml(String(c))}</td>`).join('')}</tr>`).join('')}
            </table>
            </body></html>
        `;

        const blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${org.name.replace(/\s+/g, '_')}_${title.replace(/\s+/g, '_')}.xls`;
        a.click();
        URL.revokeObjectURL(url);
        app.showToast('Excel dosyası indirildi.', 'success');
    }

    /**
     * Türkçe karakterleri kusursuz destekleyen Yazdır / PDF kaydetme penceresi açar
     */
    openPrintWindow(org, title, headers, rows) {
        const printWin = window.open('', '_blank');
        if (!printWin) {
            app.showToast('Açılır pencere engellendi. Lütfen tarayıcı izinlerini kontrol edin.', 'warning');
            return;
        }

        const html = `
            <!DOCTYPE html>
            <html lang="tr">
            <head>
                <meta charset="UTF-8">
                <title>${app.escapeHtml(org.name)} - ${app.escapeHtml(title)}</title>
                <style>
                    body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; padding: 20px; }
                    .header { border-bottom: 2px solid #0f172a; padding-bottom: 10px; margin-bottom: 15px; display: flex; justify-content: space-between; }
                    h1 { font-size: 18px; margin: 0 0 4px 0; }
                    .meta { font-size: 12px; color: #475569; }
                    table { width: 100%; border-collapse: collapse; font-size: 12px; }
                    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
                    th { background-color: #f1f5f9; font-weight: bold; }
                    tr:nth-child(even) { background-color: #f8fafc; }
                    @media print { button { display: none; } }
                </style>
            </head>
            <body>
                <div class="header">
                    <div>
                        <h1>${app.escapeHtml(org.name)} – ${app.escapeHtml(title)}</h1>
                        <div class="meta">Tarih: ${org.date} ${org.time} | Mekân: ${app.escapeHtml(org.venue)} | Tür: ${app.escapeHtml(org.type)}</div>
                    </div>
                    <button onclick="window.print()" style="padding:8px 16px;background:#2563eb;color:#fff;border:none;border-radius:4px;cursor:pointer;">PDF Kaydet / Yazdır</button>
                </div>
                <table>
                    <thead><tr>${headers.map(h => `<th>${app.escapeHtml(h)}</th>`).join('')}</tr></thead>
                    <tbody>
                        ${rows.map(r => `<tr>${r.map(c => `<td>${app.escapeHtml(String(c))}</td>`).join('')}</tr>`).join('')}
                    </tbody>
                </table>
                <script>window.onload = function() { window.print(); };</script>
            </body>
            </html>
        `;
        printWin.document.write(html);
        printWin.document.close();
    }

    /**
     * 2B Salon Yerleşim Planını vektörel SVG olarak PDF / Yazdırma penceresine aktarır
     */
    printVisualPlan() {
        const org = app.getActiveOrg();
        if (!org) {
            app.showToast('Önce bir organizasyon seçin.', 'warning');
            return;
        }

        const w = 1200;
        const h = 800;
        let svgElements = '';

        // Alanları SVG'ye ekle
        for (const z of app.state.zones) {
            const zx = z.xRatio * w;
            const zy = z.yRatio * h;
            const zw = z.wRatio * w;
            const zh = z.hRatio * h;
            svgElements += `
                <rect x="${zx}" y="${zy}" width="${zw}" height="${zh}" fill="#f1f5f9" stroke="#64748b" stroke-dasharray="6,4" stroke-width="2" rx="6" />
                <text x="${zx + zw / 2}" y="${zy + zh / 2}" font-family="Arial" font-size="14" font-weight="bold" fill="#334155" text-anchor="middle" dominant-baseline="middle">${app.escapeHtml(z.label)}</text>
            `;
        }

        // Masaları ve koltukları SVG'ye ekle
        for (const t of app.state.tables) {
            const tx = t.xRatio * w;
            const ty = t.yRatio * h;
            const tw = t.width || 110;
            const th = t.height || 110;
            const rot = t.rotation || 0;
            const seated = app.state.participants.filter(p => p.tableId === t.id);

            let shape = '';
            if (t.type === 'round') {
                shape = `<ellipse cx="${tw / 2}" cy="${th / 2}" rx="${tw / 2}" ry="${th / 2}" fill="${t.color || '#1e3a8a'}" />`;
            } else {
                shape = `<rect x="0" y="0" width="${tw}" height="${th}" rx="8" fill="${t.color || '#1e3a8a'}" />`;
            }

            let seatsSvg = '';
            const coords = seating.calculateSeatPositions(t, tw, th);
            coords.forEach((pos, idx) => {
                const sNum = idx + 1;
                const occ = seated.find(p => p.seatNumber === sNum);
                const fill = occ ? '#16a34a' : '#ffffff';
                const textFill = occ ? '#ffffff' : '#0f172a';
                seatsSvg += `
                    <circle cx="${pos.x}" cy="${pos.y}" r="9" fill="${fill}" stroke="#475569" stroke-width="1.5" />
                    <text x="${pos.x}" y="${pos.y + 3}" font-family="Arial" font-size="9" font-weight="bold" fill="${textFill}" text-anchor="middle">${sNum}</text>
                `;
            });

            svgElements += `
                <g transform="translate(${tx}, ${ty}) rotate(${rot}, ${tw / 2}, ${th / 2})">
                    ${shape}
                    <text x="${tw / 2}" y="${th / 2 - 4}" font-family="Arial" font-size="13" font-weight="bold" fill="#ffffff" text-anchor="middle">Masa ${app.escapeHtml(t.number)}</text>
                    <text x="${tw / 2}" y="${th / 2 + 12}" font-family="Arial" font-size="11" fill="#e2e8f0" text-anchor="middle">${seated.length}/${t.capacity}</text>
                    ${seatsSvg}
                </g>
            `;
        }

        const printWin = window.open('', '_blank');
        if (!printWin) return;

        printWin.document.write(`
            <!DOCTYPE html>
            <html lang="tr">
            <head>
                <meta charset="UTF-8">
                <title>${app.escapeHtml(org.name)} - Salon Yerleşim Planı</title>
                <style>
                    body { font-family: Arial, sans-serif; margin: 15px; color: #0f172a; }
                    .top { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #0f172a; padding-bottom: 8px; margin-bottom: 10px; }
                    svg { width: 100%; height: auto; max-height: 85vh; border: 1px solid #cbd5e1; background: #fff; }
                    @page { size: landscape; }
                </style>
            </head>
            <body>
                <div class="top">
                    <div>
                        <strong>${app.escapeHtml(org.name)} – Genel Salon Yerleşim Planı</strong><br>
                        <small>Mekân: ${app.escapeHtml(org.venue)} | Tarih: ${org.date} ${org.time}</small>
                    </div>
                    <small>ORGANİZA Yönetim Sistemi</small>
                </div>
                <svg viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${svgElements}</svg>
                <script>window.onload = function() { window.print(); };</script>
            </body>
            </html>
        `);
        printWin.document.close();
    }
}

window.exporter = new ExportImportManager();