'use strict';
'require baseclass';
'require rpc';

var callGetStatus = rpc.declare({
	object: 'odu',
	method: 'getStatus'
});

return baseclass.extend({
	title: _('Jio 5G ODU'),

	load: function() {
		return callGetStatus().catch(function() { return { error: 'ODU unreachable' }; });
	},

	render: function(d) {
		if (!d || d.error) {
			return E('div', { 'class': 'cbi-section' }, [
				E('em', {}, _('Jio 5G ODU unreachable (192.168.225.1)'))
			]);
		}

		var sigText = String(d.rssi || '-').replace(' / RSRP ', ' dBm / ');
		var acsN = parseInt(d.acs_count, 10);
		var acsNode = isNaN(acsN) ? E('span', {}, '-') :
			E('span', { 'style': 'font-weight:600;color:' + (acsN >= 10 ? '#1b8a2f' : '#dc2626') },
				acsN >= 10 ? (acsN + ' /etc/hosts blocks (Protected)') : ('WARNING: Only ' + acsN + ' /etc/hosts blocks!'));

		var fields = [
			_('Model / Status'), (d.model || '-') + ' | ' + (d.data_status || '-'),
			_('Operator / Band'), (d.operator || '-') + ' | ' + (d.band || '-') + ' (' + (d.bandwidth || '-') + ')',
			_('PCI / Beam'), (d.pci || '-') + ' | Beam ' + (d.beam || '-'),
			_('Signal'), sigText + ' | SINR ' + (d.sinr || '-') + ' dB | RSRQ ' + (d.rsrq || '-') + ' dB',
			_('Transmit Power'), (d.tx_power || '-'),
			_('ACS / FOTA Block'), acsNode
		];

		var table = E('table', { 'class': 'table' });
		for (var i = 0; i < fields.length; i += 2) {
			table.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left', 'width': '33%' }, [ fields[i] ]),
				E('td', { 'class': 'td left' }, [ fields[i + 1] ])
			]));
		}

		return table;
	}
});
