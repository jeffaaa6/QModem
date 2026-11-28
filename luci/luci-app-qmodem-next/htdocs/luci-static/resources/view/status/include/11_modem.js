'use strict';
'require baseclass';
'require qmodem.qmodem as qmodem';

function formatSignalNumber(raw) {
	var n = parseFloat(raw);
	if (!isFinite(n))
		return String(raw);
	var rounded = Math.round(n * 10) / 10;
	if (Object.is ? Object.is(rounded, -0) : rounded === 0)
		rounded = 0;
	return String(rounded);
}

function progressbar(value, max, min, unit) {
	var val = parseFloat(value),
		maximum = parseFloat(max),
		minimum = parseFloat(min),
		unit = unit || '';

	if (!isFinite(val)) val = 0;
	if (!isFinite(maximum)) maximum = 100;
	if (!isFinite(minimum)) minimum = 0;

	var pc = maximum !== minimum
		? Math.floor((100 / (maximum - minimum)) * (val - minimum))
		: 0;
	if (!isFinite(pc)) pc = 0;
	pc = Math.max(0, Math.min(100, pc));

	var unitStr = unit ? (' ' + unit) : '';

	return E('div', {
		'class': 'cbi-progressbar',
		'title': '%s / %s%s (%d%%)'.format(formatSignalNumber(value), formatSignalNumber(max), unitStr, pc)
	}, E('div', { 'style': 'width:%.2f%%'.format(pc) }));
}

return baseclass.extend({
	title: _('Modem Info'),

	load: function() {
		return qmodem.getModemSections().then(function(sections) {
			var promises = sections.map(function(section) {
				return Promise.all([
					qmodem.getBaseInfo(section.id),
					qmodem.getCellInfo(section.id)
				]).then(function(results) {
					var allInfo = [];
					if (results[0] && results[0].modem_info) {
						allInfo = allInfo.concat(results[0].modem_info);
					}
					if (results[1] && results[1].modem_info) {
						allInfo = allInfo.concat(results[1].modem_info);
					}
					return {
						section: section,
						info: allInfo
					};
				});
			});
			return Promise.all(promises);
		});
	},

	render: function(data) {
		var container = E('div', {});

		if (!data || data.length === 0) {
			var table = E('table', { 'class': 'table' });
			table.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left', 'width': '100%' }, [ _('No modem information available') ])
			]));
			return table;
		}

		try {
			for (var m = 0; m < data.length; m++) {
				var modem = data[m];
				var table = E('table', { 'class': 'table' });
				var fields = [];

				// Add section header
				if (modem.section && modem.section.name) {
					table.appendChild(E('tr', { 'class': 'tr table-titles' }, [
						E('th', { 'class': 'th', 'colspan': '2' }, [ modem.section.name ])
					]));
				}

				var infoArray = modem.info || [];
				for (var i = 0; i < infoArray.length; i++) {
					var entry = infoArray[i];
					var full_name = entry.full_name;
					var extra_info = entry.extra_info;
					
					if (entry.value == null) {
						continue;
					}
					
					if ((entry.class == 'Base Information') ||
						(entry.type == 'progress_bar')) {
						var label = extra_info ? '%s (%s)'.format(_(full_name), extra_info) : _(full_name);
						if (entry.type == 'progress_bar' && entry.class && entry.class != 'Cell Information') {
							label = _(entry.class) + ' · ' + label;
						}
						fields.push(label);
						fields.push(entry);
					}
				}

				if (fields.length == 0) {
					table.appendChild(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left', 'width': '100%' }, [ _('No modem information available') ])
					]));
					container.appendChild(table);
					continue;
				}

				for (var i = 0; i < fields.length; i += 2) {
					var entry = fields[i + 1];
					var type = entry.type;
					var value;
					if (type == 'progress_bar') {
						value = E('td', { 'class': 'td left' }, [
							(entry.value != null) ? progressbar(entry.value, entry.max_value, entry.min_value, entry.unit) : '?'
						]);
					} else {
						value = E('td', { 'class': 'td left' }, [ (entry.value != null) ? entry.value : '?' ]);
					}

					table.appendChild(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td left', 'width': '33%' }, [ fields[i] ]),
						value
					]));
				}

				container.appendChild(table);
			}

			return container;
		}
		catch (e) {
			var table = E('table', { 'class': 'table' });
			table.appendChild(E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td left', 'width': '100%' }, [ _('No modem information available') ])
			]));
			return table;
		}
	}
});
