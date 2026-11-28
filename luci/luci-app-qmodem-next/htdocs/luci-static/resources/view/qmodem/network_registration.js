'use strict';
'require view';
'require poll';
'require ui';
'require dom';
'require uci';
'require qmodem.qmodem as qmodem';

if (!document.getElementById('qmodem-next-css')) {
	document.head.appendChild(E('link', {
		'id': 'qmodem-next-css',
		'rel': 'stylesheet',
		'type': 'text/css',
		'href': L.resource('qmodem/qmodem-next.css')
	}));
}

var ACT_LABELS = {
	'0': '2G',
	'1': '2G',
	'2': '3G',
	'3': '2G',
	'4': '3G',
	'5': '3G',
	'6': '3G',
	'7': '4G LTE',
	'8': '2G IoT',
	'9': 'NB-IoT',
	'10': '4G / 5G 核心网',
	'11': '5G SA',
	'12': '5G SA (NG-RAN)',
	'13': 'LTE/NR'
};

function formatStatusLabel(code) {
	switch (code) {
		case 1: return _('Available');
		case 2: return _('Current');
		case 3: return _('Forbidden');
		default: return _('Unknown');
	}
}

function formatTechnologies(techMap) {
	if (!techMap || typeof techMap !== 'object')
		return _('Unknown');

	var labels = Object.keys(techMap).map(function(act) {
		return ACT_LABELS[act] || _('Unrecognized');
	});

	// 去重并保持顺序
	var unique = [];
	labels.forEach(function(item) {
		if (unique.indexOf(item) === -1)
			unique.push(item);
	});

	return unique.length ? unique.join(' / ') : _('Unknown');
}

return view.extend({
	load: function() {
		return uci.load('qmodem');
	},

	getT99Modules: function() {
		var modules = [];
		var sections = uci.sections('qmodem', 'modem-device');

		sections.forEach(function(sec) {
			var model = (sec.name || '').toLowerCase();
			if (model === 't99w368') {
				modules.push({
					id: sec['.name'],
					label: (sec.alias || sec['.name']) + ' (T99W368)'
				});
			}
		});

		return modules;
	},

	render: function() {
		var modules = this.getT99Modules();

		if (!modules.length) {
			return E('div', { 'class': 'cbi-map qmodem-page t99-page' }, [
				E('h2', {}, _('Network Registration')),
				E('div', { 'class': 'alert-message warning' },
					_('No T99W368 modem detected. Please check the modem connection and refresh this page.'))
			]);
		}

		// 组件引用
		var moduleSelect = E('select', {
			'class': 'cbi-input-select',
			'id': 't99-module'
		});
		modules.forEach(function(item) {
			moduleSelect.appendChild(E('option', { 'value': item.id }, item.label));
		});

		var noticeNode = E('p', { 'id': 't99-notice', 'role': 'status', 'aria-live': 'polite' });
		var cells = {
			connection: E('td', { 'class': 'td' }, _('Loading...')),
			radio: E('td', { 'class': 'td' }, '—'),
			registration: E('td', { 'class': 'td' }, '—'),
			operator: E('td', { 'class': 'td' }, '—'),
			selection: E('td', { 'class': 'td' }, '—'),
			address: E('td', { 'class': 'td' }, '—'),
			exit: E('td', { 'class': 'td' }, '—')
		};
		var freshnessNode = E('p', { 'class': 't99-muted' });

		var roamingCheck = E('input', {
			'id': 't99-roaming',
			'type': 'checkbox',
			'disabled': 'disabled',
			'aria-describedby': 't99-roaming-help'
		});
		var saveBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-apply',
			'disabled': 'disabled'
		}, _('Save Roaming Policy'));

		var scanBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'disabled': 'disabled'
		}, _('Scan Operators'));
		var autoBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-apply',
			'disabled': 'disabled'
		}, _('Restore Auto Selection'));

		var jobNode = E('p', { 'role': 'status', 'aria-live': 'polite' });
		var networksTbody = E('tbody', {}, [
			E('tr', { 'class': 'tr' }, [
				E('td', { 'class': 'td', 'colspan': '4' },
					_('Not scanned yet. Click "Scan Operators" to discover available networks.'))
			])
		]);
		var scanTimeNode = E('p', { 'class': 't99-muted' });

		var targetSelect = E('select', {
			'class': 'cbi-input-select',
			'id': 't99-target',
			'disabled': 'disabled'
		}, [
			E('option', { 'value': '' }, _('Please scan operators first'))
		]);
		var manualBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-apply',
			'disabled': 'disabled'
		}, _('Register Selected Operator'));

		// 状态机
		var state = {
			busy: false,
			actionPending: false,
			loaded: false,
			policyDirty: false,
			requesting: false,
			generation: 0,
			queryError: false,
			networkKey: '',
			lastData: null
		};

		function setNotice(message, isError) {
			noticeNode.textContent = message || '';
			noticeNode.className = isError ? 'alert-message warning' : '';
		}

		function setCellText(el, val) {
			el.textContent = (val == null || val === '') ? '—' : String(val);
		}

		function updateControls() {
			var disabled = state.busy || state.actionPending || !state.loaded;
			moduleSelect.disabled = state.actionPending;
			roamingCheck.disabled = disabled;
			saveBtn.disabled = disabled;
			scanBtn.disabled = disabled;
			autoBtn.disabled = disabled;
			targetSelect.disabled = state.busy || state.actionPending || !targetSelect.options.length || !targetSelect.value;
			manualBtn.disabled = disabled || !targetSelect.value || !state.lastData || !state.lastData.scan_valid;
		}

		function renderNetworks(s) {
			var operators = Array.isArray(s.operators) ? s.operators : [];
			var key = JSON.stringify(operators);

			if (key !== state.networkKey) {
				state.networkKey = key;
				var previous = targetSelect.value;
				dom.content(networksTbody, []);
				dom.content(targetSelect, []);

				operators.forEach(function(row) {
					var tr = E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td' }, row.name || row.plmn || '—'),
						E('td', { 'class': 'td' }, row.plmn || '—'),
						E('td', { 'class': 'td' }, formatStatusLabel(row.status)),
						E('td', { 'class': 'td' }, formatTechnologies(row.technologies))
					]);
					networksTbody.appendChild(tr);

					if (row.status === 1 || row.status === 2) {
						targetSelect.appendChild(E('option', { 'value': row.plmn },
							(row.name || row.plmn) + ' (' + row.plmn + ')'));
					}
				});

				if (!networksTbody.children.length) {
					networksTbody.appendChild(E('tr', { 'class': 'tr' }, [
						E('td', { 'class': 'td', 'colspan': '4' },
							_('No selectable networks yet. Click "Scan Operators", or restore auto selection if a scan failed.'))
					]));
				}

				if (!targetSelect.options.length) {
					targetSelect.appendChild(E('option', { 'value': '' },
						_('No registrable networks found, please rescan')));
				}

				var desired = previous || s.operator_plmn || (s.radio && s.radio.plmn);
				if (desired && Array.prototype.some.call(targetSelect.options, function(opt) { return opt.value === desired; })) {
					targetSelect.value = desired;
				}
			}

			if (s.scan_timestamp) {
				var scanStr = new Date(s.scan_timestamp * 1000).toLocaleString();
				scanTimeNode.textContent = _('Scan time: %s').format(scanStr) + ' ' +
					(s.scan_valid
						? _('Results remain valid for manual registration within 30 minutes.')
						: _('Results have expired, please rescan.'));
			} else {
				scanTimeNode.textContent = '';
			}
		}

		function renderState(s) {
			var conn = s.connection || {};
			var radio = s.radio || {};

			state.lastData = s;
			state.loaded = Boolean(s.integration_ready);
			state.busy = conn.code === 'selection';

			if (!s.integration_ready) {
				setNotice(_('Dial integration scripts are not ready, please complete installation first.'), true);
			}

			setCellText(cells.connection, conn.label);
			setCellText(cells.radio, s.radio_fresh ? (radio.network_type || _('Unknown')) : _('Unknown (waiting for update)'));
			setCellText(cells.registration, s.registration_text || _('Reading registration status'));

			var opName = (radio.cops && radio.cops.operator) || '';
			(s.operators || []).some(function(row) {
				if (row.plmn === radio.plmn && row.name) {
					opName = row.name;
					return true;
				}
				return false;
			});
			var opDisplay = (opName || _('Unknown')) + (radio.plmn && opName !== radio.plmn ? ' (' + radio.plmn + ')' : '');
			setCellText(cells.operator, opDisplay);

			setCellText(cells.selection, s.operator_mode === 'manual'
				? _('Manual: %s').format(s.operator_plmn || '')
				: _('Auto Selection'));

			setCellText(cells.address, (conn.addresses && conn.addresses.length)
				? conn.addresses.join(', ')
				: _('No address assigned yet'));

			setCellText(cells.exit, conn.default_exit
				? (conn.default_exit === s.nic
					? _('Cellular: %s').format(conn.default_exit)
					: _('Other interface: %s').format(conn.default_exit))
				: _('No default route'));

			if (radio.timestamp) {
				var sampleStr = new Date(radio.timestamp * 1000).toLocaleTimeString();
				freshnessNode.textContent = _('Radio status sample: %s').format(sampleStr) +
					(s.radio_age > 30 ? ' ' + _('(stale sample, waiting for modem response)') : '');
			} else {
				freshnessNode.textContent = _('No radio status sample yet, waiting for modem.');
			}

			if (!state.policyDirty) {
				roamingCheck.checked = Boolean(s.allow_roaming);
			}

			var job = s.job;
			if (job) {
				var jobText = job.message || '';
				if (state.busy) {
					jobText += ' ' + _('(elapsed %d s)').format(job.elapsed || 0);
				}
				if (job.result && job.result.recovery) {
					jobText += '; ' + job.result.recovery;
				}
				jobNode.textContent = jobText;
			} else {
				jobNode.textContent = '';
			}

			renderNetworks(s);
			updateControls();
		}

		function refreshStatus() {
			if (!moduleSelect.value) {
				setNotice(_('No T99W368 modem detected. Please check the modem connection and refresh this page.'), true);
				return Promise.resolve();
			}
			if (state.requesting || state.actionPending) {
				return Promise.resolve();
			}

			var selected = moduleSelect.value;
			var ver = state.generation;
			state.requesting = true;

			return qmodem.getT99RegistrationStatus(selected).then(function(res) {
				if (selected !== moduleSelect.value || ver !== state.generation)
					return;
				if (!res || res.ok === false) {
					throw new Error((res && res.error) || _('Failed to query registration status, please refresh.'));
				}
				renderState(res);
				if (state.queryError) {
					setNotice(_('Status polling recovered.'), false);
					state.queryError = false;
				}
			}).catch(function(err) {
				if (selected !== moduleSelect.value || ver !== state.generation)
					return;
				state.loaded = false;
				state.queryError = true;
				updateControls();
				setNotice((err && err.message) || _('Status query failed, please try again later.'), true);
			}).finally(function() {
				state.requesting = false;
			});
		}

		function submitAction(kind) {
			if (state.busy || state.actionPending || !state.loaded || !moduleSelect.value)
				return;

			var selected = moduleSelect.value;
			state.actionPending = true;
			state.generation++;
			updateControls();
			setNotice(_('Submitting...'), false);

			var promise;
			if (kind === 'policy') {
				promise = qmodem.setT99RoamingPolicy(selected, roamingCheck.checked);
			} else if (kind === 'scan') {
				promise = qmodem.submitT99Scan(selected);
			} else if (kind === 'auto') {
				promise = qmodem.submitT99AutoRegister(selected);
			} else if (kind === 'manual') {
				promise = qmodem.submitT99ManualRegister(selected, targetSelect.value);
			} else {
				state.actionPending = false;
				updateControls();
				return;
			}

			promise.then(function(res) {
				if (!res || res.ok === false) {
					throw new Error((res && res.error) || _('Operation failed, please refresh and retry.'));
				}
				if (kind === 'policy') {
					state.policyDirty = false;
					setNotice(_('Roaming policy saved and will take effect within 10 seconds.'), false);
				} else {
					state.busy = true;
					setNotice(_('Task submitted. You can stay on this page to monitor progress.'), false);
				}
			}).catch(function(err) {
				state.loaded = false;
				setNotice((err && err.message) || _('Failed to submit operation.'), true);
			}).finally(function() {
				state.actionPending = false;
				updateControls();
				refreshStatus();
			});
		}

		// 事件绑定
		moduleSelect.addEventListener('change', function() {
			state.generation++;
			state.loaded = false;
			state.busy = false;
			state.lastData = null;
			state.networkKey = '';
			state.policyDirty = false;
			updateControls();
			setNotice(_('Loading selected modem...'), false);
			refreshStatus();
		});

		roamingCheck.addEventListener('change', function() {
			state.policyDirty = true;
		});
		targetSelect.addEventListener('change', updateControls);

		saveBtn.addEventListener('click', function() { submitAction('policy'); });
		scanBtn.addEventListener('click', function() { submitAction('scan'); });
		autoBtn.addEventListener('click', function() { submitAction('auto'); });
		manualBtn.addEventListener('click', function() { submitAction('manual'); });

		// 页面布局（与 Argon v3 卡片体系对齐）
		var container = E('div', { 'class': 'cbi-map qmodem-page t99-page' }, [
			E('h2', {}, _('Network Registration')),

			E('fieldset', { 'class': 'cbi-section' }, [
				E('div', { 'class': 'qmodem-toolbar' }, [
					E('div', { 'class': 'qmodem-toolbar-main' }, [
						E('label', { 'class': 'qmodem-toolbar-label', 'for': 't99-module' }, _('Modem')),
						moduleSelect
					])
				])
			]),

			noticeNode,

			E('fieldset', { 'class': 'cbi-section t99-section', 'aria-label': _('Current Network Status') }, [
				E('h3', { 'class': 'qmodem-card-title' }, _('Current Network Status')),
				E('table', { 'class': 'table', 'aria-label': _('Current Network Status') }, [
					E('tbody', {}, [
						E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left', 'width': '33%' }, _('Data Connection')), cells.connection ]),
						E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left', 'width': '33%' }, _('Network Type')), cells.radio ]),
						E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left', 'width': '33%' }, _('Registration Status')), cells.registration ]),
						E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left', 'width': '33%' }, _('Current Operator')), cells.operator ]),
						E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left', 'width': '33%' }, _('Selection Mode')), cells.selection ]),
						E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left', 'width': '33%' }, _('Cellular Addresses')), cells.address ]),
						E('tr', { 'class': 'tr' }, [ E('td', { 'class': 'td left', 'width': '33%' }, _('IPv4 Default Exit')), cells.exit ])
					])
				]),
				E('div', { 'class': 't99-status-footer' }, [ freshnessNode ])
			]),

			E('fieldset', { 'class': 'cbi-section t99-section', 'aria-labelledby': 't99-roaming-title' }, [
				E('h3', { 'id': 't99-roaming-title', 'class': 'qmodem-card-title' }, _('Data Roaming')),
				E('div', { 'class': 'qmodem-section-body' }, [
					E('label', { 'class': 'qmodem-check-item' }, [ roamingCheck, ' ', _('Allow Data Roaming') ]),
					E('p', { 'id': 't99-roaming-help', 'class': 't99-description', 'style': 'margin: 0;' },
						_('When disabled, cellular data is only allowed while registered on the home network. Active roaming sessions will be stopped and dialing is paused when registration status is unknown. Policy is checked every 10 seconds.')),
					E('div', { 'class': 't99-actions', 'style': 'margin: 0;' }, [ saveBtn ])
				])
			]),

			E('fieldset', { 'class': 'cbi-section t99-section', 'aria-labelledby': 't99-operator-title' }, [
				E('h3', { 'id': 't99-operator-title', 'class': 'qmodem-card-title' }, _('Operator Selection')),
				E('div', { 'class': 'qmodem-section-body' }, [
					E('p', { 'class': 't99-description' },
						_('Scanning may take several minutes and interrupt cellular connectivity; switching operators temporarily disconnects data. "Available" does not guarantee your SIM is permitted to register; failures automatically fall back to auto selection. Successful manual choices are persisted across reboots.')),
					E('div', { 'class': 't99-actions' }, [ scanBtn, autoBtn ]),
					jobNode,
					E('div', { 'class': 't99-table-wrap' }, [
						E('table', { 'class': 'table cbi-section-table t99-networks', 'aria-label': _('Scanned Operators') }, [
							E('thead', {}, [
								E('tr', { 'class': 'tr table-titles' }, [
									E('th', { 'class': 'th left', 'scope': 'col' }, _('Operator')),
									E('th', { 'class': 'th left', 'scope': 'col' }, _('PLMN Code')),
									E('th', { 'class': 'th left', 'scope': 'col' }, _('Scan Status')),
									E('th', { 'class': 'th left', 'scope': 'col' }, _('Reported Technologies'))
								])
							]),
							networksTbody
						])
					]),
					scanTimeNode,
					E('div', { 'class': 't99-manual' }, [
						E('label', { 'for': 't99-target' }, _('Target Operator')),
						E('div', { 'class': 't99-actions' }, [ targetSelect, manualBtn ])
					]),
					E('p', { 'class': 't99-description', 'style': 'margin-top: 0.85rem; margin-bottom: 0;' },
						_('Operator selection and data roaming are independent settings. Even if manual registration succeeds, roaming data will remain blocked while data roaming is disabled.'))
				])
			])
		]);

		updateControls();
		refreshStatus();
		poll.add(refreshStatus, 5);

		return container;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
