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
				E('h2', {}, _('SIM Switch')),
				E('div', { 'class': 'alert-message warning' }, _('No modem configured.'))
			]);
		}

		var container = E('div', { 'class': 'cbi-map qmodem-page' });
		container.appendChild(E('h2', {}, _('SIM Switch')));
		container.appendChild(E('div', { 'class': 'cbi-map-descr' },
			_('Switch between SIM card slots. Note: Some modems may require a reboot after switching SIM slots.')));

		var select = E('select', {
			'class': 'cbi-input-select',
			'id': 'modem_selector'
		});
		modems.forEach(function(modem) {
			if (modem.enabled) {
				select.appendChild(E('option', { 'value': modem.id }, modem.name));
			}
		});

		container.appendChild(E('fieldset', { 'class': 'cbi-section' }, [
			E('div', { 'class': 'qmodem-toolbar' }, [
				E('div', { 'class': 'qmodem-toolbar-main' }, [
					E('label', { 'class': 'qmodem-toolbar-label', 'for': 'modem_selector' }, _('Modem Name')),
					select
				])
			])
		]));

		var interfaceContainer = E('div', { 'id': 'sim_switch_container' });
		container.appendChild(interfaceContainer);

		var self = this;
		var updateInterface = function() {
			var selectedId = select.value;
			var selectedModem = modems.find(function(m) { return m.id === selectedId; });
			if (selectedModem) {
				dom.content(interfaceContainer, self.createSimSwitchInterface(selectedModem));
			}
		};

		select.addEventListener('change', updateInterface);
		updateInterface();

		return container;
	},

	createSimSwitchInterface: function(modem) {
		var self = this;
		var fieldset = E('fieldset', { 'class': 'cbi-section' });
		fieldset.appendChild(E('h3', { 'class': 'qmodem-card-title' }, _('SIM Switch Status')));
		var body = E('div', { 'class': 'qmodem-section-body' });
		fieldset.appendChild(body);

		var statusSection = E('div', { 'class': 'cbi-value' });
		statusSection.appendChild(E('label', { 'class': 'cbi-value-title' }, _('SIM Switch Status')));
		var statusField = E('div', { 'class': 'cbi-value-field' }, [
			E('div', { 'class': 'spinning' }, _('Loading...'))
		]);
		statusSection.appendChild(statusField);
		body.appendChild(statusSection);

		var buttonsSection = E('div', { 'class': 'cbi-value' });
		buttonsSection.appendChild(E('label', { 'class': 'cbi-value-title' }, _('Select SIM Slot')));
		var buttonsField = E('div', { 'class': 'cbi-value-field' });
		buttonsSection.appendChild(buttonsField);
		body.appendChild(buttonsSection);

		var resultSection = E('div', { 'class': 'cbi-value', 'id': 'sim_result_section_' + modem.id, 'style': 'display: none;' });
		resultSection.appendChild(E('label', { 'class': 'cbi-value-title' }, _('Result')));
		var resultField = E('div', { 'class': 'cbi-value-field', 'id': 'sim_result_' + modem.id });
		resultSection.appendChild(resultField);
		body.appendChild(resultSection);

		Promise.all([
			qmodem.callGetSimSwitchCapabilities(modem.id),
			qmodem.getSimSlot(modem.id)
		]).then(function(results) {
			var supportResult = results[0];
			var slotResult = results[1];

			var supported = supportResult && supportResult.supportSwitch === '1';
			var currentSlot = slotResult && slotResult.sim_slot ? slotResult.sim_slot : 'N/A';
			var slots = (supportResult && Array.isArray(supportResult.simSlots)) ? supportResult.simSlots : [];
			var hideButtons = !supported || currentSlot === 'N/A' || slots.length === 0;

			var statusLines = E('div', { 'class': 'qmodem-port-lines' }, [
				E('div', {}, [
					E('strong', {}, _('Support') + ': '),
					E('span', { 'class': 'qmodem-pill ' + (supported ? 'qmodem-pill-success' : 'qmodem-pill-warning') },
						supported ? _('Supported') : _('Not Supported'))
				]),
				E('div', {}, [
					E('strong', {}, _('Current SIM Slot') + ': '),
					E('span', { 'class': 'qmodem-pill qmodem-pill-info' }, self.formatSlotDisplay(currentSlot))
				])
			]);

			var extraInfo = supportResult && supportResult.ExtraInfo;
			if (extraInfo) {
				statusLines.appendChild(E('div', { 'class': 'qmodem-muted' }, [
					E('strong', {}, _('Note') + ': '),
					E('span', {}, _(extraInfo))
				]));
			}
			dom.content(statusField, statusLines);

			var btns = [];
			if (!hideButtons) {
				var btnGroup = E('div', { 'class': 'qmodem-btn-group' });
				slots.forEach(function(slotVal) {
					var label = _('Slot %s').format(slotVal);
					var btn = E('button', {
						'type': 'button',
						'class': 'btn cbi-button' + (currentSlot == slotVal ? ' cbi-button-positive' : ' cbi-button-action'),
						'data-slot': slotVal,
						'click': supported ? function() { self.switchSimSlot(modem.id, slotVal, btns); } : null
					}, label);
					btns.push(btn);
					btnGroup.appendChild(btn);
				});
				dom.content(buttonsField, btnGroup);
			} else {
				dom.content(buttonsField, E('span', { 'class': 'qmodem-muted' },
					!supported ? _('This modem does not support SIM switching.') : '—'));
			}
		}).catch(function(e) {
			dom.content(statusField, E('div', { 'class': 'alert-message error' },
				_('Error loading SIM switch information: %s').format(e.message)));
			dom.content(buttonsField, []);
		});

		return fieldset;
	},

	formatSlotDisplay: function(slot) {
		if (!slot)
			return 'N/A';
		return _('Slot %s').format(slot);
	},

	switchSimSlot: function(modemId, slot, buttons) {
		var resultSection = document.getElementById('sim_result_section_' + modemId);
		var resultField = document.getElementById('sim_result_' + modemId);

		resultSection.style.display = '';
		dom.content(resultField, E('div', { 'class': 'spinning' }, _('Switching SIM slot...')));

		(buttons || []).forEach(function(b) { b.disabled = true; });

		qmodem.setSimSlot(modemId, slot).then(function(result) {
			(buttons || []).forEach(function(b) { b.disabled = false; });

			if (result && result.success === true) {
				dom.content(resultField, E('div', { 'class': 'alert-message success' }, [
					E('div', {}, _('SIM slot switched to Slot %s successfully.').format(slot)),
					E('div', { 'class': 'qmodem-muted' },
						_('Note: Some modems may require a reboot for the change to take effect.'))
				]));

				(buttons || []).forEach(function(b) {
					var bs = b.getAttribute('data-slot');
					b.className = 'btn cbi-button' + (bs == slot ? ' cbi-button-positive' : ' cbi-button-action');
				});
			} else {
				dom.content(resultField, E('div', { 'class': 'alert-message warning' },
					_('Failed to switch SIM slot. Please check modem status.')));
			}
		}).catch(function(e) {
			(buttons || []).forEach(function(b) { b.disabled = false; });
			dom.content(resultField, E('div', { 'class': 'alert-message error' },
				_('Error switching SIM slot: %s').format(e.message)));
		});
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
