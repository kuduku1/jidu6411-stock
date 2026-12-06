'use strict';
'require view';
'require rpc';
'require ui';

var callGetStatus = rpc.declare({ object: 'odu', method: 'getStatus' });
var callGetControl = rpc.declare({ object: 'odu', method: 'getControl' });
var callSetMode = rpc.declare({ object: 'odu', method: 'setMode', params: [ 'mode' ] });
var callDelSms = rpc.declare({ object: 'odu', method: 'delSms', params: [ 'idx' ] });
var callRebootOdu = rpc.declare({ object: 'odu', method: 'rebootOdu' });

function parseSms(raw) {
	if (!raw) return [];
	var msgs = [], lines = raw.split(/\r?\n/), cur = null;
	for (var i = 0; i < lines.length; i++) {
		var l = lines[i];
		var m = l.match(/^\+CMGL:\s*(\d+),\"([^\"]*)\",\"([^\"]*)\",[^,]*,\"([^\"]*)\"/);
		if (m) {
			if (cur) msgs.push(cur);
			cur = { idx: m[1], stat: m[2], sender: m[3], time: m[4], body: '' };
		} else if (cur && l !== 'OK' && l !== 'ERROR') {
			cur.body += (cur.body ? '\n' : '') + l;
		}
	}
	if (cur) msgs.push(cur);
	return msgs;
}

function rateMetric(val, type) {
	var n = parseFloat(val);
	if (isNaN(n)) return { text: '-', color: '#666', label: '' };
	if (type === 'rsrp') {
		if (n >= -80) return { text: n + ' dBm', color: '#1b8a2f', label: 'Excellent' };
		if (n >= -90) return { text: n + ' dBm', color: '#1b8a2f', label: 'Good' };
		if (n >= -100) return { text: n + ' dBm', color: '#d97706', label: 'Fair' };
		return { text: n + ' dBm', color: '#dc2626', label: 'Poor' };
	}
	if (type === 'sinr') {
		if (n >= 20) return { text: n + ' dB', color: '#1b8a2f', label: 'Excellent' };
		if (n >= 13) return { text: n + ' dB', color: '#1b8a2f', label: 'Good' };
		if (n >= 0) return { text: n + ' dB', color: '#d97706', label: 'Fair' };
		return { text: n + ' dB', color: '#dc2626', label: 'Poor' };
	}
	if (type === 'rsrq') {
		if (n >= -10) return { text: n + ' dB', color: '#1b8a2f', label: 'Good' };
		if (n >= -15) return { text: n + ' dB', color: '#d97706', label: 'Fair' };
		return { text: n + ' dB', color: '#dc2626', label: 'Poor' };
	}
	return { text: String(val), color: '#333', label: '' };
}

function badge(val, type) {
	var r = rateMetric(val, type);
	return E('span', { style: 'font-weight:600;color:' + r.color }, r.text + (r.label ? ' (' + r.label + ')' : ''));
}

function fmtBytesRate(bps) {
	if (bps === null || isNaN(bps) || bps < 0) return '-';
	var mbps = (bps * 8) / 1000000;
	if (mbps >= 1) return mbps.toFixed(2) + ' Mbps';
	return ((bps * 8) / 1000).toFixed(1) + ' kbps';
}

function buildSvgGraph(samples, key, color, label, unit) {
	var vals = samples.map(function(s) { return s[key]; }).filter(function(v) { return !isNaN(v); });
	if (vals.length < 2) return E('div', { style: 'color:#666;padding:8px' }, label + ': waiting for 2+ samples...');
	var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
	var avg = vals.reduce(function(a, b) { return a + b; }, 0) / vals.length;
	var pad = Math.max(2, (max - min) * 0.15);
	var lo = min - pad, hi = max + pad;
	var w = 420, h = 90;
	var pts = vals.map(function(v, idx) {
		var x = (idx / (vals.length - 1)) * (w - 16) + 8;
		var y = h - 10 - ((v - lo) / (hi - lo || 1)) * (h - 20);
		return x.toFixed(1) + ',' + y.toFixed(1);
	}).join(' ');
	var svgNS = 'http://www.w3.org/2000/svg';
	var svg = document.createElementNS(svgNS, 'svg');
	svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);
	svg.setAttribute('style', 'width:100%;max-width:460px;height:95px;border:1px solid #ddd;border-radius:4px;background:#fafafa');
	var poly = document.createElementNS(svgNS, 'polyline');
	poly.setAttribute('fill', 'none');
	poly.setAttribute('stroke', color);
	poly.setAttribute('stroke-width', '2');
	poly.setAttribute('points', pts);
	svg.appendChild(poly);
	return E('div', { style: 'margin-bottom:8px' }, [
		E('div', { style: 'font-size:12px;margin-bottom:3px' }, [
			E('strong', {}, label + ': '),
			'Min ' + min.toFixed(1) + unit + ' | Avg ' + avg.toFixed(1) + unit + ' | Max ' + max.toFixed(1) + unit + ' (' + vals.length + ' pts)'
		]),
		svg
	]);
}

return view.extend({
	load: function() {
		return Promise.all([
			callGetStatus().catch(function() { return { error: 'ODU unreachable' }; }),
			callGetControl().catch(function() { return { raw_sms: '' }; })
		]);
	},
	render: function(res) {
		var d = (res && res[0]) || {};
		var c = (res && res[1]) || {};
		var samples = [];
		var prevBytes = null;
		var pollTimer = null;
		var polling = true;

		function extractRsrp(obj) {
			if (obj.rsrp && !isNaN(parseFloat(obj.rsrp))) return String(obj.rsrp).trim();
			var m = String(obj.rssi || '').match(/RSRP\s*(-?\d+(?:\.\d+)?)/i);
			return m ? m[1] : '-';
		}
		function extractRssi(obj) {
			return String(obj.rssi || '-').replace(/\s*\/\s*RSRP\s*-?\d+(?:\.\d+)?/i, '').trim();
		}

		var infoTable = E('table', { 'class': 'table' });
		var rxTable = E('table', { 'class': 'table' });
		var nbrWarn = E('div', { style: 'display:none;padding:8px 12px;margin-bottom:8px;border-radius:4px;background:#fef3c7;border:1px solid #f59e0b;color:#92400e;font-weight:600' });
		var nbrTable = E('table', { 'class': 'table' });
		var graphBox = E('div', {});

		function updatePanel(curD, curC) {
			var uptimeStr = curD.uptime ? ('%t'.format(parseInt(curD.uptime, 10) || 0)) : '-';
			var rssiVal = extractRssi(curD);
			var rsrpVal = extractRsrp(curD);
			var nowMs = Date.now();
			var liveRate = 'Waiting for next sample...';
			var rxB = parseFloat(curD.rx_bytes), txB = parseFloat(curD.tx_bytes);
			if (!isNaN(rxB) && !isNaN(txB)) {
				if (prevBytes && (nowMs - prevBytes.t) > 500) {
					var dt = (nowMs - prevBytes.t) / 1000;
					liveRate = 'DL ' + fmtBytesRate((rxB - prevBytes.rx) / dt) + ' / UL ' + fmtBytesRate((txB - prevBytes.tx) / dt);
				}
				prevBytes = { rx: rxB, tx: txB, t: nowMs };
			}

			var acsN = parseInt(curD.acs_count, 10);
			var acsNode = isNaN(acsN) ? E('span', {}, '-') :
				E('span', { style: 'font-weight:600;color:' + (acsN >= 10 ? '#1b8a2f' : '#dc2626') },
					acsN >= 10 ? (acsN + ' /etc/hosts blocks (Protected)') : ('WARNING: Only ' + acsN + ' /etc/hosts blocks!'));

			var txP = curD.tx_power || '-';
			var txMatch = String(txP).match(/PUSCH\s*(-?\d+(?:\.\d+)?)/i);
			var txColor = (txMatch && parseFloat(txMatch[1]) >= 21) ? '#dc2626' : '#333';

			var infoFields = [
				_('ODU Model / Firmware'), (curD.model || '-') + ' (' + (curD.sw_ver || '-') + ')',
				_('IMEI / SIM Status'), (curC.imei || '-') + ' | ' + (curC.sim_status || '-'),
				_('Uptime / Status'), uptimeStr + ' | ' + (curD.data_status || '-'),
				_('Operator / Mode'), (curD.operator || '-') + ' | ' + (curD.network_mode || '-'),
				_('Band / Bandwidth'), (curD.band || '-') + ' / ' + (curD.bandwidth || '-'),
				_('Signal (RSSI / RSRP / SINR / RSRQ)'), E('span', {}, [ rssiVal + ' dBm / ', badge(rsrpVal, 'rsrp'), ' / ', badge(curD.sinr, 'sinr'), ' / ', badge(curD.rsrq, 'rsrq') ]),
				_('Transmit Power'), E('span', { style: 'font-weight:600;color:' + txColor }, txP),
				_('Live Throughput'), liveRate + ' (Peak: ' + (curD.tpt_max || '-') + ')',
				_('PCI / EARFCN / Cell ID'), (curD.pci || '-') + ' / ' + (curD.earfcn || '-') + ' / ' + (curD.ecgi || '-'),
				_('PLMN / CQI / BeamID'), (curD.nr5g_cellloc || '-') + ' | Beam ' + (curD.beam || '-'),
				_('MIMO'), (curD.mimo || '-'),
				_('ACS / FOTA Block'), acsNode,
				_('ODU Web UI'), E('a', { href: 'https://192.168.225.1/pages.html', target: '_blank', rel: 'noopener' }, 'https://192.168.225.1/pages.html')
			];
			infoTable.innerHTML = '';
			for (var i = 0; i < infoFields.length; i += 2) {
				infoTable.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td left', 'width': '33%' }, [ infoFields[i] ]),
					E('td', { 'class': 'td left' }, [ infoFields[i + 1] ])
				]));
			}

			rxTable.innerHTML = '';
			rxTable.appendChild(E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('Chain')),
				E('th', { 'class': 'th' }, _('RX Power')),
				E('th', { 'class': 'th' }, _('RSRP')),
				E('th', { 'class': 'th' }, _('SINR'))
			]));
			var chains = (curD.rx_chains || '').split(',').filter(Boolean);
			if (chains.length === 0) {
				rxTable.appendChild(E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td', colspan: 4 }, _('Waiting for AT+BNRINFO? data...')) ]));
			} else {
				chains.forEach(function(ch) {
					var p = ch.split(':');
					rxTable.appendChild(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td' }, E('strong', {}, p[0] || '-')),
						E('td', { 'class': 'td' }, (p[1] || '-') + ' dBm'),
						E('td', { 'class': 'td' }, badge(p[2], 'rsrp')),
						E('td', { 'class': 'td' }, badge(p[3], 'sinr'))
					]));
				});
			}

			var servRsrp = parseFloat(rsrpVal);
			var servPci = String(curD.pci || '').trim();
			var stronger = [];
			nbrTable.innerHTML = '';
			nbrTable.appendChild(E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('NR-ARFCN')),
				E('th', { 'class': 'th' }, _('PCI')),
				E('th', { 'class': 'th' }, _('SS-RSRP (dBm)')),
				E('th', { 'class': 'th' }, _('SS-RSRQ (dB)'))
			]));
			var nbrs = (curD.neighbors || '').split(',').filter(Boolean);
			if (nbrs.length === 0) {
				nbrTable.appendChild(E('tr', { 'class': 'tr placeholder' }, [ E('td', { 'class': 'td', colspan: 4 }, _('No neighbor cells reported yet.')) ]));
			} else {
				nbrs.forEach(function(item) {
					var p = item.split(':');
					var nRsrp = parseFloat(p[2]);
					var isStronger = (!isNaN(servRsrp) && !isNaN(nRsrp) && p[1] !== servPci && nRsrp > servRsrp);
					if (isStronger) stronger.push('PCI ' + p[1] + ' (' + p[2] + ' dBm)');
					nbrTable.appendChild(E('tr', { 'class': 'tr', style: isStronger ? 'background:#fef3c7' : '' }, [
						E('td', { 'class': 'td' }, p[0] || '-'),
						E('td', { 'class': 'td' }, (p[1] || '-') + (p[1] === servPci ? ' (Serving)' : (isStronger ? ' (Stronger!)' : ''))),
						E('td', { 'class': 'td' }, p[2] || '-'),
						E('td', { 'class': 'td' }, p[3] || '-')
					]));
				});
			}
			if (stronger.length > 0) {
				nbrWarn.style.display = 'block';
				nbrWarn.textContent = 'Neighbor Alert: Stronger than serving PCI ' + servPci + ' (' + rsrpVal + ' dBm): ' + stronger.join(', ');
			} else {
				nbrWarn.style.display = 'none';
			}

			var sRsrp = parseFloat(rsrpVal), sSinr = parseFloat(curD.sinr);
			if (!isNaN(sRsrp) || !isNaN(sSinr)) {
				samples.push({ rsrp: sRsrp, sinr: sSinr });
				if (samples.length > 60) samples.shift();
			}
			graphBox.innerHTML = '';
			graphBox.appendChild(buildSvgGraph(samples, 'rsrp', '#2563eb', 'RSRP Trend', ' dBm'));
			graphBox.appendChild(buildSvgGraph(samples, 'sinr', '#16a34a', 'SINR Trend', ' dB'));
		}

		updatePanel(d, c);

		function schedulePoll() {
			if (pollTimer) clearTimeout(pollTimer);
			if (!polling) return;
			pollTimer = setTimeout(function() {
				callGetStatus().then(function(nd) {
					if (nd && !nd.error) updatePanel(nd, c);
					schedulePoll();
				}).catch(function() { schedulePoll(); });
			}, 3000);
		}
		schedulePoll();

		var toggleBtn = E('button', {
			'class': 'btn cbi-button',
			click: function() {
				polling = !polling;
				toggleBtn.textContent = polling ? _('Pause Live (3s)') : _('Resume Live (3s)');
				if (polling) schedulePoll();
			}
		}, _('Pause Live (3s)'));
		var clearBtn = E('button', {
			'class': 'btn cbi-button',
			style: 'margin-left:6px',
			click: function() { samples = []; updatePanel(d, c); }
		}, _('Clear Graph'));

		var modeSelect = E('select', { 'class': 'cbi-input-select', id: 'odu-mode' }, [
			E('option', { value: 'Auto', selected: c.mode_pref === 'Auto' ? 'selected' : null }, _('5G SA + NSA Auto')),
			E('option', { value: 'SA', selected: c.mode_pref === 'SA' ? 'selected' : null }, _('5G SA Only')),
			E('option', { value: 'NSA', selected: c.mode_pref === 'NSA' ? 'selected' : null }, _('5G NSA Only'))
		]);
		var ctrlBox = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, _('Jio ODU Controls')),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, _('Network Mode')),
				E('div', { 'class': 'cbi-value-field' }, [
					modeSelect, ' ',
					E('button', {
						'class': 'btn cbi-button cbi-button-apply',
						click: ui.createHandlerFn(this, function() {
							return callSetMode(modeSelect.value).then(function() {
								ui.addNotification(null, E('p', _('ODU network mode updated.')), 'info');
							});
						})
					}, _('Apply Mode')), ' ',
					E('button', {
						'class': 'btn cbi-button cbi-button-negative',
						click: ui.createHandlerFn(this, function() {
							if (!confirm(_('Reboot Jio ODU (192.168.225.1) now?'))) return;
							return callRebootOdu().then(function() {
								ui.addNotification(null, E('p', _('ODU rebooting... wait ~30s.')), 'info');
							});
						})
					}, _('Reboot ODU'))
				])
			])
		]);

		var msgs = parseSms(c.raw_sms);
		var smsTable = E('table', { 'class': 'table' }, [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, _('From')),
				E('th', { 'class': 'th' }, _('Time')),
				E('th', { 'class': 'th' }, _('Message')),
				E('th', { 'class': 'th' }, _('Action'))
			])
		]);
		if (msgs.length === 0) {
			smsTable.appendChild(E('tr', { 'class': 'tr placeholder' }, [
				E('td', { 'class': 'td', colspan: 4 }, _('No SMS messages on ODU.'))
			]));
		} else {
			msgs.forEach(function(m) {
				smsTable.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, m.sender),
					E('td', { 'class': 'td' }, m.time),
					E('td', { 'class': 'td' }, m.body),
					E('td', { 'class': 'td' }, [
						E('button', {
							'class': 'btn cbi-button cbi-button-remove',
							click: ui.createHandlerFn(this, function() { return callDelSms(m.idx).then(function() { location.reload(); }); })
						}, _('Delete'))
					])
				]));
			});
		}

		return E('div', {}, [
			E('h2', {}, [ _('Jio ODU Live 5G Panel & Controls'), ' ', E('button', { 'class': 'btn cbi-button', click: function() { location.reload(); } }, _('Refresh')), ' ', toggleBtn, clearBtn ]),
			E('div', { 'class': 'cbi-section' }, [ E('h3', {}, _('Serving Cell, IMEI & Radio Metrics')), infoTable ]),
			E('div', { 'class': 'cbi-section' }, [ E('h3', {}, _('Per-Antenna Chains (RX0 - RX3)')), rxTable ]),
			E('div', { 'class': 'cbi-section' }, [ E('h3', {}, _('Signal History (3s Auto-Poll)')), graphBox ]),
			ctrlBox,
			E('div', { 'class': 'cbi-section' }, [ E('h3', {}, _('ODU SMS Inbox')), smsTable ]),
			E('div', { 'class': 'cbi-section' }, [ E('h3', {}, _('5G NR Neighbor Cells (Scan History)')), nbrWarn, nbrTable ])
		]);
	},
	handleSaveApply: null, handleSave: null, handleReset: null
});
