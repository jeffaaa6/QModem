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
				E('h2', {}, _('Advanced Configuration')),
				E('div', { 'class': 'alert-message warning' }, _('No modem configured.'))
			]);
		}

		var container = E('div', { 'class': 'cbi-map qmodem-page' });
		container.appendChild(E('h2', {}, _('Advanced Configuration')));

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

		var tabContainer = E('div', { 'id': 'tab_container' });
		container.appendChild(tabContainer);

		var self = this;
		var updateTabs = function() {
			var selectedId = select.value;
			var selectedModem = modems.find(function(m) { return m.id === selectedId; });

			if (selectedModem) {
				dom.content(tabContainer, E('div', { 'class': 'spinning' }, _('Loading...')));

				qmodem.getDisabledFeatures(selectedModem.id).then(function(result) {
					var disabledFeatures = result.disabled_features || [];
					dom.content(tabContainer, self.createTabInterface(selectedModem, disabledFeatures));
				}).catch(function(e) {
					dom.content(tabContainer, E('div', { 'class': 'alert-message warning' },
						_('Error loading features: %s').format(e.message)));
				});
			}
		};

		select.addEventListener('change', updateTabs);
		updateTabs();

		return container;
	},

	createTabInterface: function(modem, disabledFeatures) {
		var self = this;
		var container = E('div', {});

		var features = {
			'DialMode': {
				name: _('Dial Mode'),
				handler: function() { return self.createDialModeTab(modem); }
			},
			'RatPrefer': {
				name: _('Network Preference'),
				handler: function() { return self.createRatPreferTab(modem); }
			},
			'IMEI': {
				name: _('Set IMEI'),
				handler: function() { return self.createImeiTab(modem); }
			},
			'NeighborCell': {
				name: _('Neighbor Cell'),
				handler: function() { return self.createNeighborCellTab(modem); }
			},
			'LockBand': {
				name: _('Lock Band'),
				handler: function() { return self.createLockBandTab(modem); }
			},
			'RebootModem': {
				name: _('Reboot Modem'),
				handler: function() { return self.createRebootModemTab(modem); }
			}
		};

		var enabledFeatures = {};
		for (var key in features) {
			if (!disabledFeatures.includes(key)) {
				enabledFeatures[key] = features[key];
			}
		}

		if (Object.keys(enabledFeatures).length === 0) {
			return E('div', { 'class': 'alert-message warning' },
				_('No features available for this modem.'));
		}

		// 标准 LuCI2 / Argon Tab 结构：ul.cbi-tabmenu > li > a
		var tabMenu = E('ul', { 'class': 'cbi-tabmenu' });
		var tabContentContainer = E('div', { 'id': 'tab_content_container' });
		var tabContents = {};

		Object.keys(enabledFeatures).forEach(function(k, index) {
			var feature = enabledFeatures[k];

			var tabContent = E('div', {
				'class': 'qmodem-tab-panel',
				'data-tab-content': k,
				'style': index === 0 ? '' : 'display: none;'
			});

			var tabLink = E('a', {
				'href': 'javascript:void(0)',
				'click': function(ev) { ev.preventDefault(); }
			}, feature.name);

			var tabButton = E('li', {
				'class': index === 0 ? 'cbi-tab' : 'cbi-tab-disabled',
				'data-tab': k
			}, [ tabLink ]);

			tabButton.addEventListener('click', function(ev) {
				ev.preventDefault();
				tabMenu.querySelectorAll('li').forEach(function(tab) {
					tab.classList.remove('cbi-tab');
					tab.classList.add('cbi-tab-disabled');
				});
				tabButton.classList.remove('cbi-tab-disabled');
				tabButton.classList.add('cbi-tab');

				for (var tabKey in tabContents) {
					tabContents[tabKey].style.display = 'none';
				}
				tabContent.style.display = '';

				if (!tabContent.dataset.loaded) {
					dom.content(tabContent, feature.handler());
					tabContent.dataset.loaded = 'true';
				}
			});

			if (index === 0) {
				dom.append(tabContent, feature.handler());
				tabContent.dataset.loaded = 'true';
			}

			tabMenu.appendChild(tabButton);
			tabContents[k] = tabContent;
		});

		container.appendChild(tabMenu);
		for (var tk in tabContents) {
			tabContentContainer.appendChild(tabContents[tk]);
		}
		container.appendChild(tabContentContainer);

		return container;
	},

	createDialModeTab: function(modem) {
		var self = this;
		var container = E('fieldset', { 'class': 'cbi-section' });
		container.appendChild(E('h3', { 'class': 'qmodem-card-title' }, _('Dial Mode Configuration')));
		var body = E('div', { 'class': 'qmodem-section-body' });
		container.appendChild(body);

		body.appendChild(E('div', { 'class': 'cbi-section-descr' },
			_('Configure the modem dial mode (QMI/MBIM/ECM/NCM, etc.). Changes require modem reboot to take effect.')));

		var currentModeValue = E('strong', { 'id': 'current_mode_' + modem.id }, _('Loading...'));
		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Current Mode')),
			E('div', { 'class': 'cbi-value-field' }, [ currentModeValue ])
		]));

		var modeSelectionField = E('div', {
			'class': 'cbi-value-field',
			'id': 'mode_selection_' + modem.id
		}, [ E('div', { 'class': 'spinning' }, _('Loading available modes...')) ]);
		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Select Mode')),
			modeSelectionField
		]));

		var submitButton = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'id': 'submit_mode_' + modem.id,
			'disabled': true,
			'click': function() {
				var selectedMode = null;
				var radios = document.querySelectorAll('input[name="mode_' + modem.id + '"]');
				for (var i = 0; i < radios.length; i++) {
					if (radios[i].checked) {
						selectedMode = radios[i].value;
						break;
					}
				}
				if (!selectedMode) {
					ui.addNotification(null, E('p', _('Please select a mode')), 'error');
					return;
				}

				submitButton.disabled = true;
				submitButton.textContent = _('Applying...');

				qmodem.setMode(modem.id, selectedMode).then(function(result) {
					if (result && result.result) {
						ui.addNotification(null, E('p', _('Mode set successfully. Please reboot the modem.')), 'success');
						self.loadDialMode(modem, currentModeValue, modeSelectionField, submitButton);
					} else {
						ui.addNotification(null, E('p', _('Failed to set mode')), 'error');
						submitButton.disabled = false;
						submitButton.textContent = _('Apply');
					}
				}).catch(function(e) {
					ui.addNotification(null, E('p', _('Error: %s').format(e.message)), 'error');
					submitButton.disabled = false;
					submitButton.textContent = _('Apply');
				});
			}
		}, _('Apply'));

		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, ''),
			E('div', { 'class': 'cbi-value-field' }, [ submitButton ])
		]));

		self.loadDialMode(modem, currentModeValue, modeSelectionField, submitButton);
		return container;
	},

	loadDialMode: function(modem, currentModeValue, modeSelectionField, submitButton) {
		qmodem.getMode(modem.id).then(function(result) {
			if (!result || !result.mode) {
				currentModeValue.textContent = _('Error loading mode');
				dom.content(modeSelectionField, E('em', {}, _('Failed to load available modes')));
				return;
			}

			var modes = result.mode;
			var currentMode = null;
			var availableModes = [];

			for (var mode in modes) {
				availableModes.push(mode);
				if (modes[mode] === '1' || modes[mode] === 1) {
					currentMode = mode;
				}
			}

			currentModeValue.textContent = currentMode ? currentMode.toUpperCase() : _('Unknown');

			if (availableModes.length === 0) {
				dom.content(modeSelectionField, E('em', {}, _('No modes available')));
				return;
			}

			var radioContainer = E('div', { 'class': 'qmodem-option-list' });
			availableModes.forEach(function(m) {
				var radio = E('input', {
					'type': 'radio',
					'name': 'mode_' + modem.id,
					'value': m,
					'id': 'mode_' + modem.id + '_' + m,
					'checked': m === currentMode ? 'checked' : null
				});
				radioContainer.appendChild(E('label', {
					'class': 'qmodem-check-item',
					'for': 'mode_' + modem.id + '_' + m
				}, [ radio, E('span', {}, m.toUpperCase()) ]));
			});

			dom.content(modeSelectionField, radioContainer);
			submitButton.disabled = false;
			submitButton.textContent = _('Apply');
		}).catch(function(e) {
			currentModeValue.textContent = _('Error');
			dom.content(modeSelectionField, E('div', { 'class': 'alert-message error' },
				_('Error loading mode: %s').format(e.message)));
		});
	},

	createRatPreferTab: function(modem) {
		var self = this;
		var container = E('fieldset', { 'class': 'cbi-section' });
		container.appendChild(E('h3', { 'class': 'qmodem-card-title' }, _('Network Preference Configuration')));
		var body = E('div', { 'class': 'qmodem-section-body' });
		container.appendChild(body);

		body.appendChild(E('div', { 'class': 'cbi-section-descr' },
			_('Configure network preference (5G/4G/3G priority). Changes may require modem restart.')));

		var currentPrefValue = E('strong', { 'id': 'current_pref_' + modem.id }, _('Loading...'));
		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Current Preference')),
			E('div', { 'class': 'cbi-value-field' }, [ currentPrefValue ])
		]));

		var prefSelectionField = E('div', {
			'class': 'cbi-value-field',
			'id': 'pref_selection_' + modem.id
		}, [ E('div', { 'class': 'spinning' }, _('Loading available networks...')) ]);
		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Select Networks')),
			prefSelectionField
		]));

		var submitButton = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'id': 'submit_pref_' + modem.id,
			'disabled': true,
			'click': function() {
				var selectedNetworks = [];
				document.querySelectorAll('input[name="network_' + modem.id + '"]:checked').forEach(function(cb) {
					selectedNetworks.push(cb.value);
				});

				if (selectedNetworks.length === 0) {
					ui.addNotification(null, E('p', _('Please select at least one network type')), 'error');
					return;
				}

				submitButton.disabled = true;
				submitButton.textContent = _('Applying...');

				qmodem.setNetworkPrefer(modem.id, selectedNetworks).then(function(result) {
					if (result && result.result && result.result.success === false)
						throw new Error(result.result.status || _('Failed to set network preference'));
					if (result) {
						ui.addNotification(null, E('p', _('Network preference set successfully')), 'success');
						self.loadNetworkPrefer(modem, currentPrefValue, prefSelectionField, submitButton);
					} else {
						ui.addNotification(null, E('p', _('Failed to set network preference')), 'error');
						submitButton.disabled = false;
						submitButton.textContent = _('Apply');
					}
				}).catch(function(e) {
					ui.addNotification(null, E('p', _('Error: %s').format(e.message)), 'error');
					submitButton.disabled = false;
					submitButton.textContent = _('Apply');
				});
			}
		}, _('Apply'));

		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, ''),
			E('div', { 'class': 'cbi-value-field' }, [ submitButton ])
		]));

		self.loadNetworkPrefer(modem, currentPrefValue, prefSelectionField, submitButton);
		return container;
	},

	loadNetworkPrefer: function(modem, currentPrefValue, prefSelectionField, submitButton) {
		qmodem.getNetworkPrefer(modem.id).then(function(result) {
			if (!result || !result.network_prefer) {
				currentPrefValue.textContent = _('Error loading preference');
				dom.content(prefSelectionField, E('em', {}, _('Failed to load network preferences')));
				return;
			}

			var networkPrefer = result.network_prefer;
			var currentNetworks = [];
			var availableNetworks = [];

			for (var network in networkPrefer) {
				availableNetworks.push(network);
				if (networkPrefer[network] === '1' || networkPrefer[network] === 1) {
					currentNetworks.push(network);
				}
			}

			currentPrefValue.textContent = currentNetworks.length > 0 ? currentNetworks.join(', ') : _('None');

			if (availableNetworks.length === 0) {
				dom.content(prefSelectionField, E('em', {}, _('No network types available')));
				return;
			}

			var checkboxContainer = E('div', { 'class': 'qmodem-option-list' });
			availableNetworks.forEach(function(net) {
				var checkbox = E('input', {
					'type': 'checkbox',
					'name': 'network_' + modem.id,
					'value': net,
					'id': 'network_' + modem.id + '_' + net,
					'checked': networkPrefer[net] === '1' || networkPrefer[net] === 1 ? 'checked' : null
				});
				checkboxContainer.appendChild(E('label', {
					'class': 'qmodem-check-item',
					'for': 'network_' + modem.id + '_' + net
				}, [ checkbox, E('span', {}, net) ]));
			});

			dom.content(prefSelectionField, checkboxContainer);
			submitButton.disabled = false;
			submitButton.textContent = _('Apply');
		}).catch(function(e) {
			currentPrefValue.textContent = _('Error');
			dom.content(prefSelectionField, E('div', { 'class': 'alert-message error' },
				_('Error loading network preference: %s').format(e.message)));
		});
	},

	createImeiTab: function(modem) {
		var self = this;
		var container = E('fieldset', { 'class': 'cbi-section' });
		container.appendChild(E('h3', { 'class': 'qmodem-card-title' }, _('IMEI Configuration')));
		var body = E('div', { 'class': 'qmodem-section-body' });
		container.appendChild(body);

		body.appendChild(E('div', { 'class': 'cbi-section-descr' },
			_('View and modify the modem IMEI number. IMEI must be 15 digits. Changes require modem reboot to take effect.')));

		var currentImeiValue = E('strong', {
			'id': 'current_imei_' + modem.id,
			'class': 'qmodem-mono'
		}, _('Loading...'));
		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Current IMEI')),
			E('div', { 'class': 'cbi-value-field' }, [ currentImeiValue ])
		]));

		var imeiInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text qmodem-mono',
			'id': 'imei_input_' + modem.id,
			'placeholder': '123456789012345',
			'maxlength': '15',
			'pattern': '[0-9]{15}'
		});

		imeiInput.addEventListener('input', function() {
			this.value = this.value.replace(/[^0-9]/g, '');
			var btn = document.getElementById('submit_imei_' + modem.id);
			if (this.value.length === 15) {
				this.style.borderColor = '';
				if (btn) btn.disabled = false;
			} else {
				this.style.borderColor = 'var(--danger, #f5365c)';
				if (btn) btn.disabled = true;
			}
		});

		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'imei_input_' + modem.id }, _('New IMEI')),
			E('div', { 'class': 'cbi-value-field' }, [
				imeiInput,
				E('div', { 'class': 'cbi-value-description' }, _('Enter exactly 15 digits'))
			])
		]));

		var submitButton = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'id': 'submit_imei_' + modem.id,
			'disabled': true,
			'click': function() {
				var newImei = imeiInput.value.trim();
				if (newImei.length !== 15) {
					ui.addNotification(null, E('p', _('IMEI must be exactly 15 digits')), 'error');
					return;
				}
				if (!/^[0-9]{15}$/.test(newImei)) {
					ui.addNotification(null, E('p', _('IMEI must contain only numbers')), 'error');
					return;
				}
				if (!confirm(_('Are you sure you want to change the IMEI to %s? This requires modem reboot.').format(newImei))) {
					return;
				}

				submitButton.disabled = true;
				submitButton.textContent = _('Setting...');

				qmodem.setImei(modem.id, newImei).then(function(result) {
					if (result && result.result) {
						ui.addNotification(null, E('p', _('IMEI set successfully. Please reboot the modem for changes to take effect.')), 'success');
						self.loadImei(modem, currentImeiValue, imeiInput, submitButton);
					} else {
						ui.addNotification(null, E('p', _('Failed to set IMEI')), 'error');
						submitButton.disabled = false;
						submitButton.textContent = _('Apply');
					}
				}).catch(function(e) {
					ui.addNotification(null, E('p', _('Error: %s').format(e.message)), 'error');
					submitButton.disabled = false;
					submitButton.textContent = _('Apply');
				});
			}
		}, _('Apply'));

		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, ''),
			E('div', { 'class': 'cbi-value-field' }, [
				submitButton,
				E('div', { 'class': 'alert-message warning' }, [
					E('strong', {}, _('Warning: ')),
					_('Changing IMEI may be illegal in some countries. Use at your own risk.')
				])
			])
		]));

		self.loadImei(modem, currentImeiValue, imeiInput, submitButton);
		return container;
	},

	loadImei: function(modem, currentImeiValue, imeiInput, submitButton) {
		qmodem.getImei(modem.id).then(function(result) {
			if (!result || !result.imei) {
				currentImeiValue.textContent = _('Error loading IMEI');
				return;
			}
			var imei = result.imei;
			currentImeiValue.textContent = imei || _('Not available');
			if (imei && imei.length === 15) {
				imeiInput.value = imei;
				imeiInput.dispatchEvent(new Event('input'));
			}
			submitButton.textContent = _('Apply');
		}).catch(function(e) {
			currentImeiValue.textContent = _('Error');
			ui.addNotification(null, E('p', _('Error loading IMEI: %s').format(e.message)), 'error');
		});
	},

	createNeighborCellTab: function(modem) {
		var self = this;
		var container = E('fieldset', { 'class': 'cbi-section' });
		container.appendChild(E('h3', { 'class': 'qmodem-card-title' }, _('Neighbor Cell / Lock Cell')));
		var body = E('div', { 'class': 'qmodem-section-body' });
		container.appendChild(body);

		body.appendChild(E('div', { 'class': 'cbi-section-descr' },
			_('Scan neighboring cell towers and lock modem to specific cell. You can scan for nearby cells and then lock to a specific cell by copying its parameters.')));

		// 1. 邻区列表
		var neighborList = E('div', {
			'id': 'neighbor_list_' + modem.id,
			'style': 'margin-top: 0.75rem;'
		}, [ E('div', { 'class': 'qmodem-muted' }, _('Click "Scan Neighbor Cells" to search for nearby cell towers')) ]);

		var scanButton = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'id': 'scan_neighbor_' + modem.id,
			'click': function() {
				scanButton.disabled = true;
				scanButton.textContent = _('Scanning...');
				dom.content(neighborList, E('div', { 'class': 'spinning' }, _('Scanning neighbor cells...')));
				self.scanNeighborCell(modem, neighborList, scanButton);
			}
		}, _('Scan Neighbor Cells'));

		body.appendChild(E('div', { 'class': 'qmodem-subblock' }, [
			E('h4', { 'class': 'qmodem-subblock-title' }, _('Neighbor Cell List')),
			scanButton,
			neighborList
		]));

		// 2. 锁小区状态
		var statusContent = E('div', { 'id': 'lockcell_status_' + modem.id }, [
			E('div', { 'class': 'qmodem-muted' }, _('No status information available'))
		]);
		body.appendChild(E('div', { 'class': 'qmodem-subblock' }, [
			E('h4', { 'class': 'qmodem-subblock-title' }, _('Lock Cell Status')),
			statusContent
		]));

		// 3. 锁小区设置
		var settingsBlock = E('div', { 'class': 'qmodem-subblock' }, [
			E('h4', { 'class': 'qmodem-subblock-title' }, _('Lock Cell Settings')),
			E('div', { 'class': 'qmodem-muted', 'style': 'margin-bottom: 0.85rem;' },
				_('Configure cell lock parameters. You can manually enter values or use the "Copy" button from scanned cells.'))
		]);

		var bandInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'id': 'band_input_' + modem.id,
			'placeholder': _('NR Band') + ' (N41/41/5041)'
		});
		var bandRow = E('div', { 'class': 'cbi-value', 'style': 'display: none;' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'band_input_' + modem.id }, _('Band')),
			E('div', { 'class': 'cbi-value-field' }, [ bandInput ])
		]);

		var scsSelect = E('select', { 'class': 'cbi-input-select', 'id': 'scs_select_' + modem.id }, [
			E('option', { 'value': '0' }, '15KHZ'),
			E('option', { 'value': '1' }, '30KHZ')
		]);
		var scsRow = E('div', { 'class': 'cbi-value', 'style': 'display: none;' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'scs_select_' + modem.id }, _('SCS')),
			E('div', { 'class': 'cbi-value-field' }, [ scsSelect ])
		]);

		var ratSelect = E('select', {
			'class': 'cbi-input-select',
			'id': 'rat_select_' + modem.id,
			'change': function() {
				var isNR = this.value === '1';
				bandRow.style.display = isNR ? '' : 'none';
				scsRow.style.display = isNR ? '' : 'none';
			}
		}, [
			E('option', { 'value': '0' }, 'LTE'),
			E('option', { 'value': '1' }, 'NR')
		]);

		var pciInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'id': 'pci_input_' + modem.id,
			'placeholder': _('Physical Cell ID')
		});
		var arfcnInput = E('input', {
			'type': 'text',
			'class': 'cbi-input-text',
			'id': 'arfcn_input_' + modem.id,
			'placeholder': _('Absolute Radio Frequency Channel Number')
		});
		var bootHookCheckbox = E('input', {
			'type': 'checkbox',
			'id': 'boot_hook_lockcell_' + modem.id
		});

		var unlockButton = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-reset',
			'id': 'unlock_button_' + modem.id,
			'click': function() {
				var btn = this;
				btn.disabled = true;
				btn.textContent = _('Unlocking...');
				qmodem.setNeighborCell(modem.id, {
					rat: '0', pci: '', arfcn: '', band: '', scs: '', en_boot_hook: '0'
				}).then(function(result) {
					if (result) {
						ui.addNotification(null, E('p', _('Cell unlocked successfully')), 'success');
						self.updateLockCellStatus(modem, statusContent);
					} else {
						ui.addNotification(null, E('p', _('Failed to unlock cell')), 'error');
					}
				}).catch(function(e) {
					ui.addNotification(null, E('p', _('Error: %s').format(e.message)), 'error');
				}).finally(function() {
					btn.disabled = false;
					btn.textContent = _('Unlock Cell');
				});
			}
		}, _('Unlock Cell'));

		var submitButton = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'id': 'submit_lockcell_' + modem.id,
			'click': function() {
				var config = {
					rat: ratSelect.value,
					pci: pciInput.value.trim(),
					arfcn: arfcnInput.value.trim(),
					band: bandInput.value.trim(),
					scs: scsSelect.value,
					en_boot_hook: bootHookCheckbox.checked ? '1' : '0'
				};
				if (!config.pci || !config.arfcn) {
					ui.addNotification(null, E('p', _('PCI and ARFCN are required')), 'error');
					return;
				}
				if (config.rat === '1' && !config.band) {
					ui.addNotification(null, E('p', _('Band is required for NR')), 'error');
					return;
				}

				submitButton.disabled = true;
				submitButton.textContent = _('Applying...');
				qmodem.setNeighborCell(modem.id, config).then(function(result) {
					if (result) {
						ui.addNotification(null, E('p', _('Lock cell configuration applied successfully')), 'success');
						self.updateLockCellStatus(modem, statusContent);
					} else {
						ui.addNotification(null, E('p', _('Failed to apply lock cell configuration')), 'error');
					}
				}).catch(function(e) {
					ui.addNotification(null, E('p', _('Error: %s').format(e.message)), 'error');
				}).finally(function() {
					submitButton.disabled = false;
					submitButton.textContent = _('Apply');
				});
			}
		}, _('Apply'));

		settingsBlock.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'rat_select_' + modem.id }, _('RAT')),
			E('div', { 'class': 'cbi-value-field' }, [ ratSelect ])
		]));
		settingsBlock.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'pci_input_' + modem.id }, _('PCI')),
			E('div', { 'class': 'cbi-value-field' }, [ pciInput ])
		]));
		settingsBlock.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'arfcn_input_' + modem.id }, _('ARFCN')),
			E('div', { 'class': 'cbi-value-field' }, [ arfcnInput ])
		]));
		settingsBlock.appendChild(bandRow);
		settingsBlock.appendChild(scsRow);
		settingsBlock.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'boot_hook_lockcell_' + modem.id }, _('Boot Hook')),
			E('div', { 'class': 'cbi-value-field' }, [
				E('label', { 'class': 'qmodem-check-item' }, [
					bootHookCheckbox,
					E('span', {}, _('Reapply lock cell command after modem initialization'))
				])
			])
		]));
		settingsBlock.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, ''),
			E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'class': 'qmodem-btn-group' }, [ unlockButton, submitButton ])
			])
		]));
		body.appendChild(settingsBlock);

		this.neighborCellInputs = this.neighborCellInputs || {};
		this.neighborCellInputs[modem.id] = {
			rat: ratSelect, pci: pciInput, arfcn: arfcnInput,
			band: bandInput, scs: scsSelect, bootHook: bootHookCheckbox,
			bandRow: bandRow, scsRow: scsRow
		};

		self.updateLockCellStatus(modem, statusContent);
		return container;
	},

	scanNeighborCell: function(modem, neighborList, scanButton) {
		var self = this;

		qmodem.getNeighborCell(modem.id).then(function(result) {
			if (!result) {
				dom.content(neighborList, E('div', { 'class': 'alert-message warning' },
					_('No result returned from neighbor cell scan')));
				return;
			}
			result = result.neighborcell;
			var nrCells = result.NR || [];
			var lteCells = result.LTE || [];
			var lockcellStatus = result.lockcell_status || {};
			var bootHookStatus = result.lockcell_boot_hook || {};

			var statusContent = document.getElementById('lockcell_status_' + modem.id);
			if (statusContent) {
				self.updateLockCellStatus(modem, statusContent, lockcellStatus, bootHookStatus);
			}

			if (nrCells.length === 0 && lteCells.length === 0) {
				dom.content(neighborList, E('div', { 'class': 'alert-message info' },
					_('No neighbor cells found. Make sure the modem has network signal.')));
				return;
			}

			var out = E('div', {});
			var buildGroup = function(title, cells, ratType, ratVal) {
				if (!cells.length) return;
				var tbl = E('table', { 'class': 'table cbi-section-table' }, [
					E('thead', {}, [
						E('tr', { 'class': 'tr cbi-section-table-titles' }, [
							E('th', { 'class': 'th left', 'style': 'width: 10%;' }, _('RAT')),
							E('th', { 'class': 'th left' }, _('Cell Information')),
							E('th', { 'class': 'th right', 'style': 'width: 12%;' }, _('Action'))
						])
					]),
					E('tbody', {}, cells.map(function(cell) {
						return self.createNeighborCellRow(modem, ratType, cell, ratVal);
					}))
				]);
				out.appendChild(E('div', { 'style': 'margin-top: 0.75rem;' }, [
					E('h4', { 'class': 'qmodem-subblock-title' }, title),
					tbl
				]));
			};

			buildGroup(_('LTE Cells'), lteCells, 'LTE', 0);
			buildGroup(_('NR (5G) Cells'), nrCells, 'NR', 1);
			dom.content(neighborList, out);
		}).catch(function(e) {
			console.error('getNeighborCell error:', e);
			dom.content(neighborList, E('div', { 'class': 'alert-message error' },
				_('Error scanning neighbor cells: %s').format(e.message || e.toString())));
		}).finally(function() {
			scanButton.disabled = false;
			scanButton.textContent = _('Scan Neighbor Cells');
		});
	},

	createNeighborCellRow: function(modem, ratType, cellInfo, ratValue) {
		var self = this;
		var ratBadge = E('span', {
			'class': 'qmodem-pill ' + (ratType === 'NR' ? 'qmodem-pill-success' : 'qmodem-pill-info')
		}, ratType);

		var infoWrapper = E('div', { 'class': 'qmodem-cell-attrs' });
		for (var key in cellInfo) {
			if (cellInfo[key] !== '' && cellInfo[key] !== null && cellInfo[key] !== undefined) {
				infoWrapper.appendChild(E('span', {}, [
					E('strong', {}, key + ': '),
					E('span', { 'class': 'qmodem-mono' }, cellInfo[key].toString())
				]));
			}
		}

		var copyButton = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-apply',
			'click': function() {
				if (!self.neighborCellInputs || !self.neighborCellInputs[modem.id]) {
					ui.addNotification(null, E('p', _('Configuration inputs not found')), 'error');
					return;
				}
				var inputs = self.neighborCellInputs[modem.id];
				inputs.rat.value = ratValue.toString();
				inputs.pci.value = cellInfo.pci || '';
				inputs.arfcn.value = cellInfo.arfcn || '';
				inputs.band.value = cellInfo.band || '';
				inputs.bandRow.style.display = ratValue === 1 ? '' : 'none';
				inputs.scsRow.style.display = ratValue === 1 ? '' : 'none';
				ui.addNotification(null, E('p', _('Cell parameters copied to settings')), 'info');
			}
		}, _('Copy'));

		return E('tr', { 'class': 'tr cbi-section-table-row' }, [
			E('td', { 'class': 'td left' }, [ ratBadge ]),
			E('td', { 'class': 'td left' }, [ infoWrapper ]),
			E('td', { 'class': 'td right' }, [ copyButton ])
		]);
	},

	updateLockCellStatus: function(modem, statusContent, lockcellStatus, bootHookStatus) {
		var self = this;
		function renderStatus(status, bhStatus) {
			var inputs = self.neighborCellInputs && self.neighborCellInputs[modem.id];
			if (inputs && inputs.bootHook && bhStatus) {
				inputs.bootHook.checked = !!bhStatus.enabled;
			}

			var statusItems = [];
			for (var key in status) {
				if (status[key] !== '' && status[key] !== null && status[key] !== undefined) {
					statusItems.push(key + ': ' + status[key].toString().toUpperCase());
				}
			}
			if (bhStatus && bhStatus.enabled) {
				statusItems.push(_('Boot Hook') + ': ' + _('Enabled') + ' (' +
					_('Delay') + ': ' + (bhStatus.delay || '15') + 's)');
			}

			if (statusItems.length === 0) {
				dom.content(statusContent, E('div', { 'class': 'qmodem-muted' }, _('Cell is unlocked (no lock active)')));
			} else {
				var statusDiv = E('div', { 'class': 'qmodem-port-lines' });
				statusItems.forEach(function(item) {
					statusDiv.appendChild(E('div', { 'class': 'qmodem-mono' }, item));
				});
				dom.content(statusContent, statusDiv);
			}
		}

		if (!lockcellStatus) {
			qmodem.getNeighborCell(modem.id).then(function(result) {
				result = result && result.neighborcell;
				if (result && result.lockcell_status) {
					renderStatus(result.lockcell_status, result.lockcell_boot_hook || {});
				} else {
					dom.content(statusContent, E('div', { 'class': 'qmodem-muted' }, _('No status information available')));
				}
			}).catch(function() {
				dom.content(statusContent, E('div', { 'class': 'qmodem-muted' }, _('Error loading status')));
			});
			return;
		}
		renderStatus(lockcellStatus, bootHookStatus || {});
	},

	createLockBandTab: function(modem) {
		var self = this;
		var container = E('fieldset', { 'class': 'cbi-section' });
		container.appendChild(E('h3', { 'class': 'qmodem-card-title' }, _('Lock Band Configuration')));
		var body = E('div', { 'class': 'qmodem-section-body' });
		container.appendChild(body);

		body.appendChild(E('div', { 'class': 'cbi-section-descr' },
			_('Lock modem to specific frequency bands. Select bands for each network type (UMTS/LTE/NR).')));

		var lockbandContent = E('div', { 'id': 'lockband_content_' + modem.id }, [
			E('div', { 'class': 'spinning' }, _('Loading band configuration...'))
		]);
		body.appendChild(lockbandContent);

		self.loadLockBand(modem, lockbandContent);
		return container;
	},

	loadLockBand: function(modem, lockbandContent) {
		var self = this;

		qmodem.getLockBand(modem.id).then(function(result) {
			if (!result) {
				dom.content(lockbandContent, E('div', { 'class': 'alert-message warning' },
					_('No result returned from getLockBand')));
				return;
			}

			var lockband = result.lockband || result;
			if (!lockband || typeof lockband !== 'object') {
				dom.content(lockbandContent, E('div', { 'class': 'alert-message warning' },
					_('Invalid lockband data structure')));
				return;
			}

			var bandClasses = Object.keys(lockband).filter(function(key) {
				return lockband[key] && typeof lockband[key] === 'object' &&
					(lockband[key].available_band || lockband[key].lock_band);
			});

			if (bandClasses.length === 0) {
				dom.content(lockbandContent, E('div', { 'class': 'alert-message info' },
					_('No bands available for this modem')));
				return;
			}

			var container = E('div', {});
			var lockbandState = {};

			bandClasses.forEach(function(bandClass) {
				var bandData = lockband[bandClass];
				if (!bandData || typeof bandData !== 'object') return;

				var availableBands = bandData.available_band || [];
				if (!Array.isArray(availableBands) || availableBands.length === 0) return;

				var lockedBands = bandData.lock_band || [];
				if (typeof lockedBands === 'string') {
					lockedBands = lockedBands.split(',').filter(function(b) { return b.length > 0; });
				}
				if (!Array.isArray(lockedBands)) lockedBands = [];

				lockbandState[bandClass] = { available: availableBands, locked: lockedBands };

				var bandBlock = E('div', { 'class': 'qmodem-subblock' });
				bandBlock.appendChild(E('h4', { 'class': 'qmodem-subblock-title' }, bandClass));

				var lockedDisplay = E('strong', { 'id': 'locked_' + modem.id + '_' + bandClass });
				self.updateLockedDisplay(lockedDisplay, lockbandState[bandClass].locked, lockbandState[bandClass].available);

				bandBlock.appendChild(E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Locked Bands')),
					E('div', { 'class': 'cbi-value-field' }, [ lockedDisplay ])
				]));

				var grid = E('div', { 'class': 'qmodem-band-grid' });
				bandData.available_band.forEach(function(band) {
					var checkbox = E('input', {
						'type': 'checkbox',
						'name': 'band_' + modem.id + '_' + bandClass,
						'value': band.band_id,
						'id': 'band_' + modem.id + '_' + bandClass + '_' + band.band_id,
						'checked': lockbandState[bandClass].locked.includes(band.band_id.toString()) ? 'checked' : null,
						'change': function() {
							var idStr = band.band_id.toString();
							if (this.checked) {
								if (!lockbandState[bandClass].locked.includes(idStr)) {
									lockbandState[bandClass].locked.push(idStr);
								}
							} else {
								lockbandState[bandClass].locked = lockbandState[bandClass].locked.filter(function(b) {
									return b !== idStr;
								});
							}
							self.updateLockedDisplay(lockedDisplay, lockbandState[bandClass].locked, bandData.available_band);
						}
					});

					grid.appendChild(E('label', {
						'class': 'qmodem-check-item',
						'for': 'band_' + modem.id + '_' + bandClass + '_' + band.band_id
					}, [ checkbox, E('span', {}, band.band_name) ]));
				});

				bandBlock.appendChild(E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, _('Select Bands')),
					E('div', { 'class': 'cbi-value-field' }, [ grid ])
				]));

				var selectAllBtn = E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-neutral',
					'click': function() {
						var allSelected = lockbandState[bandClass].locked.length === bandData.available_band.length;
						if (allSelected) {
							lockbandState[bandClass].locked = [];
							grid.querySelectorAll('input[type="checkbox"]').forEach(function(cb) { cb.checked = false; });
						} else {
							lockbandState[bandClass].locked = bandData.available_band.map(function(b) { return b.band_id.toString(); });
							grid.querySelectorAll('input[type="checkbox"]').forEach(function(cb) { cb.checked = true; });
						}
						self.updateLockedDisplay(lockedDisplay, lockbandState[bandClass].locked, bandData.available_band);
					}
				}, _('Select All / None'));

				var applyBtn = E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-action',
					'click': function() {
						var params = {
							band_class: bandClass,
							lock_band: lockbandState[bandClass].locked.sort(function(a, b) {
								return parseInt(a, 10) - parseInt(b, 10);
							}).join(',')
						};

						applyBtn.disabled = true;
						applyBtn.textContent = _('Applying...');

						qmodem.setLockBand(modem.id, params).then(function(res) {
							if (res) {
								ui.addNotification(null, E('p', _('Lock band configuration applied for %s').format(bandClass)), 'success');
								self.loadLockBand(modem, lockbandContent);
							} else {
								ui.addNotification(null, E('p', _('Failed to apply lock band configuration')), 'error');
								applyBtn.disabled = false;
								applyBtn.textContent = _('Apply');
							}
						}).catch(function(e) {
							ui.addNotification(null, E('p', _('Error: %s').format(e.message)), 'error');
							applyBtn.disabled = false;
							applyBtn.textContent = _('Apply');
						});
					}
				}, _('Apply'));

				bandBlock.appendChild(E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, ''),
					E('div', { 'class': 'cbi-value-field' }, [
						E('div', { 'class': 'qmodem-btn-group' }, [ selectAllBtn, applyBtn ])
					])
				]));

				container.appendChild(bandBlock);
			});

			dom.content(lockbandContent, container);
		}).catch(function(e) {
			console.error('getLockBand error:', e);
			dom.content(lockbandContent, E('div', { 'class': 'alert-message error' }, [
				E('p', {}, _('Error loading lock band configuration:')),
				E('p', {}, e.message || e.toString()),
				E('p', { 'class': 'qmodem-muted' }, _('Please check browser console for more details'))
			]));
		});
	},

	updateLockedDisplay: function(displayElement, lockedBands, availableBands) {
		if (lockedBands.length === 0) {
			displayElement.textContent = _('None (All bands unlocked)');
			displayElement.className = 'qmodem-muted';
			return;
		}

		var bandNames = lockedBands.map(function(bandId) {
			var band = availableBands.find(function(b) {
				return b.band_id.toString() === bandId.toString();
			});
			return band ? band.band_name : bandId;
		});

		displayElement.textContent = bandNames.join(', ');
		displayElement.className = 'qmodem-band-active';
	},

	createRebootModemTab: function(modem) {
		var self = this;
		var container = E('fieldset', { 'class': 'cbi-section' });
		container.appendChild(E('h3', { 'class': 'qmodem-card-title' }, _('Reboot Modem')));
		var body = E('div', { 'class': 'qmodem-section-body' });
		container.appendChild(body);

		body.appendChild(E('div', { 'class': 'cbi-section-descr' },
			_('Reboot the modem device. Soft reboot restarts the modem firmware, hard reboot power cycles the modem.')));

		var rebootField = E('div', {
			'class': 'cbi-value-field',
			'id': 'reboot_buttons_' + modem.id
		}, [ E('div', { 'class': 'spinning' }, _('Loading reboot capabilities...')) ]);

		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Reboot Options')),
			rebootField
		]));

		self.loadRebootCaps(modem, rebootField);
		return container;
	},

	loadRebootCaps: function(modem, rebootField) {
		qmodem.getRebootCaps(modem.id).then(function(result) {
			if (!result || !result.reboot_caps) {
				dom.content(rebootField, E('em', {}, _('Failed to load reboot capabilities')));
				return;
			}

			var caps = result.reboot_caps;
			var hasSoftReboot = caps.soft_reboot_caps === '1' || caps.soft_reboot_caps === 1;
			var hasHardReboot = caps.hard_reboot_caps === '1' || caps.hard_reboot_caps === 1;

			if (!hasSoftReboot && !hasHardReboot) {
				dom.content(rebootField, E('em', {}, _('No reboot methods available for this modem')));
				return;
			}

			var btnGroup = E('div', { 'class': 'qmodem-btn-group' });

			if (hasSoftReboot) {
				var softRebootBtn = E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-action',
					'id': 'soft_reboot_' + modem.id,
					'click': function() {
						if (!confirm(_('Are you sure you want to perform a soft reboot? The modem will restart and may lose connection temporarily.'))) {
							return;
						}
						softRebootBtn.disabled = true;
						softRebootBtn.textContent = _('Rebooting...');
						qmodem.doReboot(modem.id, 'soft').then(function(res) {
							if (res && res.result && res.result.status === '1') {
								ui.addNotification(null, E('p', _('Soft reboot initiated successfully. The modem is restarting...')), 'success');
								setTimeout(function() {
									softRebootBtn.disabled = false;
									softRebootBtn.textContent = _('Soft Reboot');
								}, 10000);
							} else {
								ui.addNotification(null, E('p', _('Failed to initiate soft reboot')), 'error');
								softRebootBtn.disabled = false;
								softRebootBtn.textContent = _('Soft Reboot');
							}
						}).catch(function(e) {
							ui.addNotification(null, E('p', _('Error: %s').format(e.message)), 'error');
							softRebootBtn.disabled = false;
							softRebootBtn.textContent = _('Soft Reboot');
						});
					}
				}, _('Soft Reboot'));
				btnGroup.appendChild(softRebootBtn);
			}

			if (hasHardReboot) {
				var hardRebootBtn = E('button', {
					'type': 'button',
					'class': 'btn cbi-button cbi-button-negative',
					'id': 'hard_reboot_' + modem.id,
					'click': function() {
						if (!confirm(_('Are you sure you want to perform a hard reboot? This will power cycle the modem and may cause a longer disconnection.'))) {
							return;
						}
						hardRebootBtn.disabled = true;
						hardRebootBtn.textContent = _('Rebooting...');
						qmodem.doReboot(modem.id, 'hard').then(function(res) {
							if (res && res.result && res.result.status === '1') {
								ui.addNotification(null, E('p', _('Hard reboot initiated successfully. The modem is restarting...')), 'success');
								setTimeout(function() {
									hardRebootBtn.disabled = false;
									hardRebootBtn.textContent = _('Hard Reboot');
								}, 15000);
							} else {
								ui.addNotification(null, E('p', _('Failed to initiate hard reboot')), 'error');
								hardRebootBtn.disabled = false;
								hardRebootBtn.textContent = _('Hard Reboot');
							}
						}).catch(function(e) {
							ui.addNotification(null, E('p', _('Error: %s').format(e.message)), 'error');
							hardRebootBtn.disabled = false;
							hardRebootBtn.textContent = _('Hard Reboot');
						});
					}
				}, _('Hard Reboot'));
				btnGroup.appendChild(hardRebootBtn);
			}

			var descLines = E('div', { 'class': 'qmodem-port-lines qmodem-muted', 'style': 'margin-top: 0.85rem;' });
			if (hasSoftReboot) {
				descLines.appendChild(E('div', {}, [
					E('strong', {}, _('Soft Reboot') + ': '),
					E('span', {}, _('Restarts the modem firmware without power cycling. Faster but may not resolve all issues.'))
				]));
			}
			if (hasHardReboot) {
				descLines.appendChild(E('div', {}, [
					E('strong', {}, _('Hard Reboot') + ': '),
					E('span', {}, _('Power cycles the modem completely. Takes longer but ensures a full restart.'))
				]));
			}

			dom.content(rebootField, E('div', {}, [ btnGroup, descLines ]));
		}).catch(function(e) {
			dom.content(rebootField, E('div', { 'class': 'alert-message error' },
				_('Error loading reboot capabilities: %s').format(e.message)));
		});
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
