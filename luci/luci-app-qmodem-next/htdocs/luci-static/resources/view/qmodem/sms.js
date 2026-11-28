'use strict';
'require view';
'require poll';
'require ui';
'require dom';
'require qmodem.sms as smsService';
'require qmodem.sms-address as smsAddress';

if (!document.getElementById('qmodem-next-css')) {
	document.head.appendChild(E('link', {
		'id': 'qmodem-next-css',
		'rel': 'stylesheet',
		'type': 'text/css',
		'href': L.resource('qmodem/qmodem-next.css')
	}));
}

return view.extend({
	getUtcOffsetSetting: function(type) {
		var key = 'qmodem_sms_utc_offset_' + type;
		return localStorage.getItem(key) === 'true';
	},

	setUtcOffsetSetting: function(type, enabled) {
		var key = 'qmodem_sms_utc_offset_' + type;
		localStorage.setItem(key, enabled ? 'true' : 'false');
	},

	adjustTimestampForUtcOffset: function(timestamp, type) {
		if (this.getUtcOffsetSetting(type)) {
			return timestamp - 28800;
		}
		return timestamp;
	},

	load: function() {
		return smsService.getModems();
	},

	render: function(modems) {
		var self = this;
		var container = E('div', { 'class': 'cbi-map qmodem-page' });
		container.appendChild(E('h2', { 'name': 'content' }, _('SMS Messages')));
		container.appendChild(E('div', { 'class': 'cbi-map-descr' },
			_('View and manage SMS messages. Messages are grouped by sender/recipient.')));

		modems = modems.filter(function(m) { return m.enabled; });

		if (modems.length === 0) {
			container.appendChild(E('div', { 'class': 'alert-message warning' },
				_('No modems configured or all modems are disabled.')));
			return container;
		}

		var select = E('select', {
			'class': 'cbi-input-select',
			'id': 'sms_modem_selector'
		});
		modems.forEach(function(modem) {
			select.appendChild(E('option', { 'value': modem.id }, modem.name));
		});

		var contentArea = E('div', { 'id': 'sms-list-content' });

		var newConversationBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-add',
			'click': function(ev) {
				ev.preventDefault();
				self.showNewConversationDialog(select.value);
			}
		}, _('New Conversation'));

		var refreshBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'click': function(ev) {
				ev.preventDefault();
				var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
				dom.content(contentArea, loading);
				self.loadSmsList(contentArea, loading, select.value);
			}
		}, _('Refresh'));

		// 顶部工具栏：模组选择 + 常用操作一步到位
		container.appendChild(E('fieldset', { 'class': 'cbi-section' }, [
			E('div', { 'class': 'qmodem-toolbar' }, [
				E('div', { 'class': 'qmodem-toolbar-main' }, [
					E('label', { 'class': 'qmodem-toolbar-label', 'for': 'sms_modem_selector' }, _('Modem Name')),
					select
				]),
				E('div', { 'class': 'qmodem-btn-group' }, [ newConversationBtn, refreshBtn ])
			])
		]));

		// 主体：对话列表紧随工具栏展示
		var loadingDiv = E('div', { 'class': 'spinning' }, _('Loading...'));
		contentArea.appendChild(loadingDiv);
		container.appendChild(contentArea);

		// 低频配置项（模式 / 轮询 / 时区 / 存储位置）收进下方折叠卡片，打开即见短信
		var timezoneReceivedCheckbox = E('input', {
			'type': 'checkbox',
			'id': 'sms_utc_offset_received_checkbox',
			'checked': self.getUtcOffsetSetting('received') ? 'checked' : null
		});
		var timezoneSentCheckbox = E('input', {
			'type': 'checkbox',
			'id': 'sms_utc_offset_sent_checkbox',
			'checked': self.getUtcOffsetSetting('sent') ? 'checked' : null
		});
		var smsModeSelect = E('select', { 'class': 'cbi-input-select', 'id': 'sms_mode_select' }, [
			E('option', { 'value': 'direct' }, _('Direct modem access')),
			E('option', { 'value': 'database_poll' }, _('Database with polling')),
			E('option', { 'value': 'database_urc' }, _('Database with URC'))
		]);
		var pollIntervalInput = E('input', {
			'type': 'number', 'class': 'cbi-input-text', 'min': '60', 'max': '3600',
			'id': 'sms_poll_interval_input'
		});
		var smsAutoDeleteCheckbox = E('input', {
			'type': 'checkbox',
			'id': 'sms_auto_delete_checkbox'
		});

		var readingSelect = E('select', { 'class': 'cbi-input-select', 'id': 'sms_reading_storage' }, [
			E('option', { 'value': 'ME' }, _('Mobile Equipment (ME)')),
			E('option', { 'value': 'SM' }, _('SIM Card (SM)')),
			E('option', { 'value': 'Loading', 'selected': 'selected' }, _('Loading...'))
		]);
		var writingSelect = E('select', { 'class': 'cbi-input-select', 'id': 'sms_writing_storage' }, [
			E('option', { 'value': 'ME' }, _('Mobile Equipment (ME)')),
			E('option', { 'value': 'SM' }, _('SIM Card (SM)')),
			E('option', { 'value': 'Loading', 'selected': 'selected' }, _('Loading...'))
		]);
		var etcSelect = E('select', { 'class': 'cbi-input-select', 'id': 'sms_etc_storage' }, [
			E('option', { 'value': 'ME' }, _('Mobile Equipment (ME)')),
			E('option', { 'value': 'SM' }, _('SIM Card (SM)')),
			E('option', { 'value': 'Loading', 'selected': 'selected' }, _('Loading...'))
		]);
		var setStorageBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-apply',
			'id': 'sms_set_storage_btn',
			'click': function(ev) {
				ev.preventDefault();
				self.setSmsStorage(select.value, readingSelect, writingSelect, etcSelect);
			}
		}, _('Apply Storage Settings'));

		var settingsDetails = E('details', { 'class': 'cbi-section qmodem-details' }, [
			E('summary', {}, _('SMS Mode') + ' / ' + _('SMS Storage')),
			E('div', { 'class': 'qmodem-section-body' }, [
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'sms_mode_select' }, _('SMS Mode')),
					E('div', { 'class': 'cbi-value-field' }, [ smsModeSelect ])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'sms_poll_interval_input' }, _('Poll Interval (seconds)')),
					E('div', { 'class': 'cbi-value-field' }, [ pollIntervalInput ])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'sms_auto_delete_checkbox' }, _('Auto Delete from SIM')),
					E('div', { 'class': 'cbi-value-field' }, [
						E('label', { 'class': 'qmodem-check-item' }, [
							smsAutoDeleteCheckbox,
							E('span', {}, _('Automatically delete SMS from SIM card after reading'))
						])
					])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'sms_utc_offset_received_checkbox' }, _('Parse received SMS time as UTC+0')),
					E('div', { 'class': 'cbi-value-field' }, [
						E('label', { 'class': 'qmodem-check-item' }, [
							timezoneReceivedCheckbox,
							E('span', {}, _('Adjust received messages for local timezone (UTC+8)'))
						])
					])
				]),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title', 'for': 'sms_utc_offset_sent_checkbox' }, _('Parse sent SMS time as UTC+0')),
					E('div', { 'class': 'cbi-value-field' }, [
						E('label', { 'class': 'qmodem-check-item' }, [
							timezoneSentCheckbox,
							E('span', {}, _('Adjust sent messages for local timezone (UTC+8)'))
						]),
						E('div', { 'class': 'qmodem-muted', 'style': 'margin-top: 0.35rem;' },
							_('Enable if SMS timestamps appear 8 hours ahead (e.g., UTC+8 local time parsed as UTC+0)'))
					])
				]),
				E('div', { 'class': 'qmodem-subblock' }, [
					E('h4', { 'class': 'qmodem-subblock-title' }, _('SMS Storage')),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title', 'for': 'sms_reading_storage' }, _('Reading Storage')),
						E('div', { 'class': 'cbi-value-field' }, [ readingSelect ])
					]),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title', 'for': 'sms_writing_storage' }, _('Writing Storage')),
						E('div', { 'class': 'cbi-value-field' }, [ writingSelect ])
					]),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title', 'for': 'sms_etc_storage' }, _('Other Storage')),
						E('div', { 'class': 'cbi-value-field' }, [ etcSelect ])
					]),
					E('div', { 'class': 'cbi-value' }, [
						E('label', { 'class': 'cbi-value-title' }, ''),
						E('div', { 'class': 'cbi-value-field' }, [ setStorageBtn ])
					])
				])
			])
		]);
		container.appendChild(settingsDetails);

		// 初始加载
		var selectedModem = select.value;
		this.loadBackendConfig(selectedModem, smsModeSelect, pollIntervalInput, smsAutoDeleteCheckbox);
		this.loadSmsStorage(selectedModem, readingSelect, writingSelect, etcSelect);
		this.loadSmsList(contentArea, loadingDiv, selectedModem);

		select.addEventListener('change', function() {
			self.loadBackendConfig(select.value, smsModeSelect, pollIntervalInput, smsAutoDeleteCheckbox);
			self.loadSmsStorage(select.value, readingSelect, writingSelect, etcSelect);
			var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
			dom.content(contentArea, loading);
			self.loadSmsList(contentArea, loading, select.value);
		});

		timezoneReceivedCheckbox.addEventListener('change', function() {
			self.setUtcOffsetSetting('received', timezoneReceivedCheckbox.checked);
			var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
			dom.content(contentArea, loading);
			self.loadSmsList(contentArea, loading, select.value);
		});

		timezoneSentCheckbox.addEventListener('change', function() {
			self.setUtcOffsetSetting('sent', timezoneSentCheckbox.checked);
			var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
			dom.content(contentArea, loading);
			self.loadSmsList(contentArea, loading, select.value);
		});

		function saveBackendConfig() {
			var interval = +pollIntervalInput.value;
			return smsService.configure(select.value, smsModeSelect.value, interval, null,
				smsAutoDeleteCheckbox.checked).then(function() {
				ui.addNotification(null, E('p', _('Configuration saved')), 'info');
			}).catch(function(err) {
				ui.addNotification(null, E('p', _('Failed to save configuration: ') + err.message), 'error');
			});
		}
		smsModeSelect.addEventListener('change', saveBackendConfig);
		pollIntervalInput.addEventListener('change', saveBackendConfig);
		smsAutoDeleteCheckbox.addEventListener('change', saveBackendConfig);

		poll.add(function() {
			self.pollSmsList(contentArea, select.value);
		}, 10);

		return container;
	},

	loadSmsList: function(contentArea, loadingDiv, configSection) {
		var self = this;

		smsService.listSms(configSection).then(function(result) {
			if (result.conversations && result.conversations.length > 0) {
				result.conversations.forEach(function(conv) {
					if (conv.messages && conv.messages.length > 0) {
						conv.messages.forEach(function(msg) {
							if (msg.timestamp && msg.type) {
								msg.timestamp = self.adjustTimestampForUtcOffset(msg.timestamp, msg.type);
							}
						});
						conv.messages.sort(function(a, b) {
							return a.timestamp - b.timestamp;
						});
					}
				});
			}

			if (loadingDiv && loadingDiv.parentNode) {
				dom.content(contentArea, null);
			}

			if (result.error) {
				contentArea.appendChild(E('div', { 'class': 'alert-message error' },
					_('Error loading SMS: ') + result.error));
				return;
			}

			self.renderConversationsList(contentArea, result.conversations || [], configSection);
		}).catch(function(err) {
			if (loadingDiv && loadingDiv.parentNode) {
				dom.content(contentArea, null);
			}
			contentArea.appendChild(E('div', { 'class': 'alert-message error' },
				_('Failed to load SMS: ') + err.message));
		});
	},

	pollSmsList: function(contentArea, configSection) {
		var self = this;

		smsService.listSms(configSection).then(function(result) {
			if (!result.error && result.conversations) {
				if (result.conversations.length > 0) {
					result.conversations.forEach(function(conv) {
						if (conv.messages && conv.messages.length > 0) {
							conv.messages.forEach(function(msg) {
								if (msg.timestamp && msg.type) {
									msg.timestamp = self.adjustTimestampForUtcOffset(msg.timestamp, msg.type);
								}
							});
							conv.messages.sort(function(a, b) {
								return a.timestamp - b.timestamp;
							});
						}
					});
				}
				self.renderConversationsList(contentArea, result.conversations, configSection);
			}
		}).catch(function(err) {
			console.error('Poll error:', err);
		});
	},

	renderConversationsList: function(contentArea, conversations, configSection) {
		dom.content(contentArea, null);

		var listFieldset = E('fieldset', { 'class': 'cbi-section' }, [
			E('h3', { 'class': 'qmodem-card-title' }, [
				E('span', {}, _('Conversations')),
				E('span', { 'class': 'qmodem-pill qmodem-pill-info' }, String(conversations ? conversations.length : 0))
			])
		]);

		if (!conversations || conversations.length === 0) {
			listFieldset.appendChild(E('div', { 'class': 'qmodem-section-body' }, [
				E('div', { 'class': 'alert-message info', 'style': 'margin: 0;' }, _('No messages found'))
			]));
			contentArea.appendChild(listFieldset);
			return;
		}

		var table = E('table', { 'class': 'table cbi-section-table' }, [
			E('thead', {}, [
				E('tr', { 'class': 'tr cbi-section-table-titles' }, [
					E('th', { 'class': 'th left', 'style': 'width: 28%' }, _('Contact')),
					E('th', { 'class': 'th left', 'style': 'width: 48%' }, _('Last Message')),
					E('th', { 'class': 'th left', 'style': 'width: 16%' }, _('Time')),
					E('th', { 'class': 'th center', 'style': 'width: 8%' }, _('Count'))
				])
			])
		]);

		var tbody = E('tbody', {});

		for (var i = 0; i < conversations.length; i++) {
			var conv = conversations[i];
			var lastMsg = conv.messages && conv.messages.length > 0
				? conv.messages[conv.messages.length - 1]
				: null;

			var contact = smsService.formatPhoneNumber(conv.contact);
			var preview = lastMsg ? smsService.truncateMessage(lastMsg.content, 48) : '';
			var time = lastMsg ? smsService.formatTimestamp(lastMsg.timestamp) : '';
			var count = conv.messages ? conv.messages.length : 0;
			var unreadCount = conv.unread_count || 0;

			var row = E('tr', {
				'class': 'tr cbi-section-table-row sms-table-row' + (unreadCount > 0 ? ' sms-unread-conversation' : ''),
				'data-contact': conv.contact
			}, [
				E('td', { 'class': 'td left' }, [
					contact,
					unreadCount > 0 ? E('span', { 'class': 'qmodem-badge-unread' }, String(unreadCount)) : ''
				]),
				E('td', { 'class': 'td left' }, preview),
				E('td', { 'class': 'td left' }, time),
				E('td', { 'class': 'td center' }, String(count))
			]);

			row.addEventListener('click', L.bind(function(c) {
				L.ui.showModal(_('Loading...'), E('div', { 'class': 'spinning' }));
				window.location.href = L.url('admin/modem/qmodem/sms/conversation', encodeURIComponent(c));
			}, this, conv.contact));

			tbody.appendChild(row);
		}

		table.appendChild(tbody);
		listFieldset.appendChild(table);
		contentArea.appendChild(listFieldset);
	},

	showNewConversationDialog: function(configSection) {
		var phoneField = E('input', {
			'type': 'text',
			'id': 'new-conversation-phone',
			'class': 'cbi-input-text',
			'placeholder': _('Enter phone number')
		});
		var address = smsAddress.create(function() { return phoneField.value; }, function() { return configSection; });
		phoneField.addEventListener('input', address.update);

		var modalContent = E('div', { 'class': 'cbi-section' }, [
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, _('Phone Number')),
				E('div', { 'class': 'cbi-value-field' }, [ phoneField ])
			]),
			address.node,
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, _('Message')),
				E('div', { 'class': 'cbi-value-field' }, [
					E('textarea', {
						'id': 'new-conversation-message',
						'class': 'cbi-input-textarea',
						'rows': '4',
						'placeholder': _('Enter your message here...')
					})
				])
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, _('Encoding')),
				E('div', { 'class': 'cbi-value-field' }, [
					E('select', {
						'id': 'new-conversation-encoding',
						'class': 'cbi-input-select'
					}, [
						E('option', { 'value': '7bit' }, _('7-bit (ASCII)')),
						E('option', { 'value': '16bit', 'selected': 'selected' }, _('16-bit (Unicode)'))
					])
				])
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, _('Length')),
				E('div', { 'class': 'cbi-value-field' }, [
					E('span', { 'id': 'new-conversation-counter', 'class': 'qmodem-muted' }, '0 / 70')
				])
			])
		]);

		ui.showModal(_('New Conversation'), [
			modalContent,
			E('div', { 'class': 'right' }, [
				E('button', {
					'class': 'cbi-button cbi-button-neutral',
					'click': function() { ui.hideModal(); }
				}, _('Cancel')),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-save',
					'id': 'new-conversation-send-btn',
					'click': function() {
						var phoneInput = document.getElementById('new-conversation-phone');
						var messageInput = document.getElementById('new-conversation-message');
						var encodingInput = document.getElementById('new-conversation-encoding');

						var phone = phoneInput.value.trim();
						var message = messageInput.value.trim();
						var encoding = encodingInput.value;

						if (!phone) {
							ui.addNotification(null, E('p', _('Please enter a phone number')), 'error');
							return;
						}
						if (!message) {
							ui.addNotification(null, E('p', _('Please enter a message')), 'error');
							return;
						}

						try {
							phone = address.recipient();
						} catch (err) {
							ui.addNotification(null, E('p', _(err.message)), 'error');
							return;
						}

						ui.hideModal();
						ui.showModal(_('Sending...'), E('div', { 'class': 'spinning' }, _('Sending message...')));

						smsService.sendSms(configSection, phone, message, encoding).then(function(result) {
							ui.hideModal();
							if (result.error) {
								ui.addNotification(null, E('p', _('Failed to send SMS: ') + result.error), 'error');
								return;
							}
							if (result.success) {
								ui.addNotification(null, E('p', _('Message sent successfully')), 'info');
								setTimeout(function() {
									window.location.href = L.url('admin/modem/qmodem/sms/conversation', encodeURIComponent(phone));
								}, 500);
							}
						}).catch(function(err) {
							ui.hideModal();
							ui.addNotification(null, E('p', _('Failed to send SMS: ') + err.message), 'error');
						});
					}
				}, _('Send'))
			])
		]);

		var textarea = document.getElementById('new-conversation-message');
		var encodingSelect = document.getElementById('new-conversation-encoding');
		var counter = document.getElementById('new-conversation-counter');

		var updateCounter = function() {
			var text = textarea.value;
			var encoding = encodingSelect.value;
			var maxLength = encoding === '7bit' ? 160 : 70;
			var parts = Math.ceil(text.length / maxLength);

			if (parts > 1) {
				maxLength = encoding === '7bit' ? 153 : 66;
				parts = Math.ceil(text.length / maxLength);
			}

			counter.textContent = text.length + ' / ' + maxLength +
				(parts > 1 ? ' (' + parts + ' parts)' : '');
			counter.className = text.length > maxLength * 5
				? 'qmodem-counter-danger'
				: (parts > 1 ? 'qmodem-counter-warn' : 'qmodem-muted');
		};

		textarea.addEventListener('input', updateCounter);
		encodingSelect.addEventListener('change', updateCounter);
	},

	loadBackendConfig: function(configSection, smsModeSelect, pollIntervalInput, smsAutoDeleteCheckbox) {
		return smsService.getConfig(configSection).then(function(config) {
			smsModeSelect.value = config.mode || 'database_poll';
			pollIntervalInput.value = config.poll_interval || 300;
			smsAutoDeleteCheckbox.checked = !!config.auto_delete;
		});
	},

	loadSmsStorage: function(configSection, readingSelect, writingSelect, etcSelect) {
		readingSelect.value = 'Loading';
		writingSelect.value = 'Loading';
		etcSelect.value = 'Loading';

		return smsService.getSmsStorage(configSection).then(function(result) {
			if (result.error) {
				console.error('Failed to get SMS storage:', result.error);
				ui.addNotification(null, E('p', _('Failed to get SMS storage: ') + result.error), 'error');
				return;
			}
			if (!result.storage) {
				console.error('No storage info returned');
				return;
			}

			var storage = result.storage;
			if (storage.mem1) readingSelect.value = storage.mem1;
			if (storage.mem2) writingSelect.value = storage.mem2;
			if (storage.mem3) etcSelect.value = storage.mem3;

			var meText = _('Mobile Equipment (ME)');
			var smText = _('SIM Card (SM)');

			if (storage.ME && storage.ME.total > 0) {
				meText += ' (' + storage.ME.used + '/' + storage.ME.total + ')';
			}
			if (storage.SM && storage.SM.total > 0) {
				smText += ' (' + storage.SM.used + '/' + storage.SM.total + ')';
			}

			[readingSelect, writingSelect, etcSelect].forEach(function(sel) {
				var meOption = sel.querySelector('option[value="ME"]');
				var smOption = sel.querySelector('option[value="SM"]');
				if (meOption) meOption.textContent = meText;
				if (smOption) smOption.textContent = smText;
			});
		}).catch(function(err) {
			console.error('Error loading SMS storage:', err);
			ui.addNotification(null, E('p', _('Error loading SMS storage: ') + err.message), 'error');
		});
	},

	setSmsStorage: function(configSection, readingSelect, writingSelect, etcSelect) {
		var self = this;
		var mem1 = readingSelect.value;
		var mem2 = writingSelect.value;
		var mem3 = etcSelect.value;

		if (mem1 === 'Loading' || mem2 === 'Loading') {
			ui.addNotification(null, E('p', _('Please wait for storage info to load')), 'warning');
			return;
		}

		ui.showModal(_('Setting SMS Storage'), E('div', { 'class': 'spinning' }, _('Applying settings...')));

		return smsService.setSmsStorage(configSection, mem1, mem2, mem3).then(function(result) {
			ui.hideModal();
			if (result.error) {
				ui.addNotification(null, E('p', _('Failed to set SMS storage: ') + result.error), 'error');
				return;
			}
			if (result.success) {
				ui.addNotification(null, E('p', _('SMS storage settings applied successfully')), 'info');
				self.loadSmsStorage(configSection, readingSelect, writingSelect, etcSelect);
			} else {
				ui.addNotification(null, E('p', _('Failed to set SMS storage')), 'error');
			}
		}).catch(function(err) {
			ui.hideModal();
			ui.addNotification(null, E('p', _('Error setting SMS storage: ') + err.message), 'error');
		});
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
