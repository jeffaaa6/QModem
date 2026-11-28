'use strict';
'require view';
'require ui';
'require dom';
'require qmodem.qmodem as qmodem';

if (!document.getElementById('qmodem-next-css')) {
	document.head.appendChild(E('link', {
		'id': 'qmodem-next-css',
		'rel': 'stylesheet',
		'type': 'text/css',
		'href': L.resource('qmodem/qmodem-next.css')
	}));
}

return view.extend({
	load: function() {
		return qmodem.getModemSections();
	},

	render: function(modems) {
		if (!modems || modems.length === 0) {
			return E('div', { 'class': 'cbi-map qmodem-page' }, [
				E('h2', {}, _('AT Debug')),
				E('div', { 'class': 'alert-message warning' }, _('No modem configured.'))
			]);
		}

		var container = E('div', { 'class': 'cbi-map qmodem-page' });
		container.appendChild(E('h2', {}, _('AT Debug')));

		// 顶部模组选择工具栏
		var select = E('select', {
			'class': 'cbi-input-select',
			'id': 'modem_selector'
		});
		modems.forEach(function(modem) {
			if (modem.enabled) {
				select.appendChild(E('option', { 'value': modem.id }, modem.name));
			}
		});

		var selectorSection = E('fieldset', { 'class': 'cbi-section' }, [
			E('div', { 'class': 'qmodem-toolbar' }, [
				E('div', { 'class': 'qmodem-toolbar-main' }, [
					E('label', { 'class': 'qmodem-toolbar-label', 'for': 'modem_selector' }, _('Modem Name')),
					select
				])
			])
		]);
		container.appendChild(selectorSection);

		var interfaceContainer = E('div', { 'id': 'at_interface_container' });
		container.appendChild(interfaceContainer);

		var self = this;
		var updateInterface = function() {
			var selectedId = select.value;
			var selectedModem = modems.find(function(m) { return m.id === selectedId; });
			if (selectedModem) {
				dom.content(interfaceContainer, self.createAtInterface(selectedModem));
			}
		};

		select.addEventListener('change', updateInterface);
		updateInterface();

		return container;
	},

	createAtInterface: function(modem) {
		var fieldset = E('fieldset', { 'class': 'cbi-section' });
		fieldset.appendChild(E('h3', { 'class': 'qmodem-card-title' }, _('AT Command')));
		var body = E('div', { 'class': 'qmodem-section-body' });
		fieldset.appendChild(body);

		// 可用 AT 端口信息
		var portSection = E('div', { 'class': 'cbi-value' });
		portSection.appendChild(E('label', { 'class': 'cbi-value-title' }, _('Available AT Ports')));
		var portInfo = E('div', { 'class': 'cbi-value-field' }, [
			E('div', { 'class': 'spinning' }, _('Loading...'))
		]);
		portSection.appendChild(portInfo);
		body.appendChild(portSection);

		qmodem.getAtCfg(modem.id).then(function(cfg) {
			if (!cfg || !cfg.at_cfg) {
				dom.content(portInfo, E('div', { 'class': 'alert-message warning' }, _('Failed to load AT configuration')));
				return;
			}

			var infoLines = E('div', { 'class': 'qmodem-port-lines' });
			infoLines.appendChild(E('div', {}, [
				E('strong', {}, _('Current Port') + ': '),
				E('span', { 'class': 'qmodem-mono' }, cfg.at_cfg.using_port || 'N/A')
			]));

			if (cfg.at_cfg.ports && cfg.at_cfg.ports.length > 0) {
				infoLines.appendChild(E('div', {}, [
					E('strong', {}, _('Configured Ports') + ': '),
					E('span', { 'class': 'qmodem-mono' }, cfg.at_cfg.ports.join(', '))
				]));
			}

			if (cfg.at_cfg.other_ttys && cfg.at_cfg.other_ttys.length > 0) {
				infoLines.appendChild(E('div', {}, [
					E('strong', {}, _('Detected Ports') + ': '),
					E('span', { 'class': 'qmodem-mono' }, cfg.at_cfg.other_ttys.join(', '))
				]));
			}
			dom.content(portInfo, infoLines);

			// 端口选择下拉框
			var ports = [];
			if (cfg.at_cfg.ports) ports = ports.concat(cfg.at_cfg.ports);
			if (cfg.at_cfg.other_ttys) ports = ports.concat(cfg.at_cfg.other_ttys);

			var portSelectSection = E('div', { 'class': 'cbi-value' });
			portSelectSection.appendChild(E('label', { 'class': 'cbi-value-title' }, _('Select AT Port')));
			var portSelectField = E('div', { 'class': 'cbi-value-field' });
			var dropdown = new ui.Dropdown(
				cfg.at_cfg.using_port || (ports.length > 0 ? ports[0] : ''),
				ports.reduce(function(obj, port) {
					obj[port] = port;
					return obj;
				}, {}),
				{ id: 'at_port_' + modem.id, sort: false }
			);
			portSelectField.appendChild(dropdown.render());
			portSelectSection.appendChild(portSelectField);
			body.appendChild(portSelectSection);

			// Ubus AT 守护进程开关
			var ubusSection = E('div', { 'class': 'cbi-value' });
			ubusSection.appendChild(E('label', { 'class': 'cbi-value-title', 'for': 'use_ubus_' + modem.id }, _('Use Ubus AT Daemon')));
			var ubusCheckbox = E('input', {
				'type': 'checkbox',
				'id': 'use_ubus_' + modem.id,
				'checked': modem.use_ubus !== '0'
			});
			ubusSection.appendChild(E('div', { 'class': 'cbi-value-field' }, [
				E('label', { 'class': 'qmodem-check-item' }, [
					ubusCheckbox,
					E('span', {}, _('Enable to use Ubus AT daemon instead of direct serial port access'))
				])
			]));
			body.appendChild(ubusSection);

			// AT 命令输入与发送按钮同行排列
			var cmdInput = E('input', {
				'type': 'text',
				'class': 'cbi-input-text qmodem-mono',
				'id': 'at_command_' + modem.id,
				'placeholder': 'AT+CIMI'
			});

			var responseDiv = E('textarea', {
				'id': 'at_response_' + modem.id,
				'class': 'qmodem-terminal-output',
				'rows': 16,
				'readonly': 'readonly'
			}, _('Click "Send AT Command" to execute'));

			var executeCmd = function() {
				var portEl = document.getElementById('at_port_' + modem.id);
				var port = portEl ? portEl.value : (cfg.at_cfg.using_port || '');
				var cmd = cmdInput.value.trim();
				var useUbus = ubusCheckbox.checked ? '1' : '0';

				if (!cmd) {
					responseDiv.value = _('Error: Please enter AT command');
					return;
				}

				sendBtn.disabled = true;
				responseDiv.value = _('Sending command...');

				qmodem.sendAt(modem.id, port, cmd, useUbus).then(function(result) {
					if (result && result.at_cfg) {
						var text = '';
						text += 'Status: ' + (result.at_cfg.status === '1' ? 'Success' : 'Failed') + '\n';
						text += 'Command: ' + (result.at_cfg.cmd || '') + '\n';
						text += 'Response:\n' + (result.at_cfg.res || 'No response');
						responseDiv.value = text;
					} else {
						responseDiv.value = _('No response received');
					}
				}).catch(function(e) {
					responseDiv.value = _('Error: %s').format(e.message);
				}).finally(function() {
					sendBtn.disabled = false;
				});
			};

			var sendBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-action',
				'click': executeCmd
			}, _('Send AT Command'));

			cmdInput.addEventListener('keydown', function(ev) {
				if (ev.key === 'Enter') {
					ev.preventDefault();
					executeCmd();
				}
			});

			var cmdSection = E('div', { 'class': 'cbi-value' });
			cmdSection.appendChild(E('label', { 'class': 'cbi-value-title', 'for': 'at_command_' + modem.id }, _('AT Command')));
			cmdSection.appendChild(E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'class': 'qmodem-input-row' }, [ cmdInput, sendBtn ])
			]));
			body.appendChild(cmdSection);

			// 快捷命令
			if (cfg.at_cfg.cmds && cfg.at_cfg.cmds.length > 0) {
				var quickSection = E('div', { 'class': 'cbi-value' });
				quickSection.appendChild(E('label', { 'class': 'cbi-value-title' }, _('Quick Commands')));
				var quickList = E('div', { 'class': 'qmodem-quick-cmds' });

				cfg.at_cfg.cmds.forEach(function(cmd) {
					if (cmd.name && cmd.value) {
						quickList.appendChild(E('button', {
							'type': 'button',
							'class': 'btn cbi-button cbi-button-neutral',
							'title': cmd.value,
							'click': function() {
								cmdInput.value = cmd.value;
								cmdInput.focus();
							}
						}, cmd.name));
					}
				});

				quickSection.appendChild(E('div', { 'class': 'cbi-value-field' }, [ quickList ]));
				body.appendChild(quickSection);
			}

			// 响应输出区
			var responseSection = E('div', { 'class': 'cbi-value' });
			responseSection.appendChild(E('label', { 'class': 'cbi-value-title', 'for': 'at_response_' + modem.id }, _('Response')));
			responseSection.appendChild(E('div', { 'class': 'cbi-value-field' }, [ responseDiv ]));
			body.appendChild(responseSection);
		}).catch(function(e) {
			dom.content(portInfo, E('div', { 'class': 'alert-message error' },
				_('Error loading AT configuration: %s').format(e.message)));
		});

		return fieldset;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
