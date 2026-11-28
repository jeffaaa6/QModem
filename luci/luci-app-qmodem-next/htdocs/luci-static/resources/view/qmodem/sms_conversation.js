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
		var hash = window.location.hash || window.location.pathname;
		var match = hash.match(/\/conversation\/([^\/\?#]+)/);
		var contact = match ? decodeURIComponent(match[1]) : null;

		return Promise.all([
			smsService.getModems(),
			Promise.resolve(contact)
		]);
	},

	render: function(loadResult) {
		var self = this;
		var modems = loadResult[0];
		var contact = loadResult[1];

		if (!contact) {
			return E('div', { 'class': 'cbi-map qmodem-page' }, [
				E('h2', {}, _('SMS Conversation')),
				E('div', { 'class': 'alert-message error' }, _('Invalid contact'))
			]);
		}

		modems = modems.filter(function(m) { return m.enabled; });

		if (modems.length === 0) {
			return E('div', { 'class': 'cbi-map qmodem-page' }, [
				E('h2', {}, _('SMS Conversation')),
				E('div', { 'class': 'alert-message warning' },
					_('No modems configured or all modems are disabled.'))
			]);
		}

		var container = E('div', { 'class': 'cbi-map qmodem-page' });

		// 顶部标题与返回按钮
		var headerDiv = E('div', { 'class': 'sms-conversation-header' }, [
			E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-neutral',
				'click': function(ev) {
					ev.preventDefault();
					window.location.href = L.url('admin/modem/qmodem/sms');
				}
			}, '← ' + _('Back')),
			E('h2', {}, _('Conversation with ') + smsService.formatPhoneNumber(contact))
		]);
		container.appendChild(headerDiv);

		// 顶部模组选择工具栏
		var select = E('select', {
			'class': 'cbi-input-select',
			'id': 'sms_modem_selector'
		});
		modems.forEach(function(modem) {
			select.appendChild(E('option', { 'value': modem.id }, modem.name));
		});

		container.appendChild(E('fieldset', { 'class': 'cbi-section' }, [
			E('div', { 'class': 'qmodem-toolbar' }, [
				E('div', { 'class': 'qmodem-toolbar-main' }, [
					E('label', { 'class': 'qmodem-toolbar-label', 'for': 'sms_modem_selector' }, _('Modem Name')),
					select
				])
			])
		]));

		// 消息气泡区域
		var messagesArea = E('div', {
			'id': 'sms-messages-area',
			'class': 'sms-messages-area'
		});
		var loadingDiv = E('div', { 'class': 'spinning' }, _('Loading messages...'));
		messagesArea.appendChild(loadingDiv);
		container.appendChild(messagesArea);

		var selectedModem = select.value;
		this.replyModem = selectedModem;
		this.replyRecipient = contact;

		// 回复消息卡片
		var replyForm = this.createReplyForm(contact, selectedModem, messagesArea, loadingDiv, select);
		container.appendChild(replyForm);

		// 时区偏移等低频项收纳进底部折叠卡片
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

		var tzDetails = E('details', { 'class': 'cbi-section qmodem-details' }, [
			E('summary', {}, _('Parse received SMS time as UTC+0')),
			E('div', { 'class': 'qmodem-section-body' }, [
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
				])
			])
		]);
		container.appendChild(tzDetails);

		// 加载对话
		this.loadConversation(messagesArea, loadingDiv, selectedModem, contact);

		select.addEventListener('change', function() {
			self.replyModem = select.value;
			self.replyRecipient = contact;
			self.replyAddress.load();
			var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
			dom.content(messagesArea, loading);
			self.loadConversation(messagesArea, loading, select.value, contact);
		});

		timezoneReceivedCheckbox.addEventListener('change', function() {
			self.setUtcOffsetSetting('received', timezoneReceivedCheckbox.checked);
			var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
			dom.content(messagesArea, loading);
			self.loadConversation(messagesArea, loading, select.value, contact);
		});

		timezoneSentCheckbox.addEventListener('change', function() {
			self.setUtcOffsetSetting('sent', timezoneSentCheckbox.checked);
			var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
			dom.content(messagesArea, loading);
			self.loadConversation(messagesArea, loading, select.value, contact);
		});

		poll.add(function() {
			self.pollConversation(messagesArea, select.value, contact);
		}, 5);

		return container;
	},

	createReplyForm: function(contact, configSection, messagesArea, loadingDiv, select) {
		var self = this;

		var fieldset = E('fieldset', { 'class': 'cbi-section' });
		fieldset.appendChild(E('h3', { 'class': 'qmodem-card-title' }, _('Send Message')));
		var body = E('div', { 'class': 'qmodem-section-body' });
		fieldset.appendChild(body);

		this.replyAddress = smsAddress.create(
			function() { return self.replyRecipient || contact; },
			function() { return select ? select.value : configSection; }
		);
		body.appendChild(this.replyAddress.node);

		var textarea = E('textarea', {
			'id': 'sms-reply-text',
			'class': 'cbi-input-textarea',
			'rows': '3',
			'placeholder': _('Enter your message here...')
		});
		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'sms-reply-text' }, _('Message')),
			E('div', { 'class': 'cbi-value-field' }, [ textarea ])
		]));

		var encodingSelect = E('select', {
			'id': 'sms-encoding',
			'class': 'cbi-input-select'
		}, [
			E('option', { 'value': '7bit' }, _('7-bit (ASCII)')),
			E('option', { 'value': '16bit', 'selected': 'selected' }, _('16-bit (Unicode)'))
		]);
		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title', 'for': 'sms-encoding' }, _('Encoding')),
			E('div', { 'class': 'cbi-value-field' }, [ encodingSelect ])
		]));

		var counter = E('span', { 'id': 'sms-char-counter', 'class': 'qmodem-muted' }, '0 / 70');
		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, _('Length')),
			E('div', { 'class': 'cbi-value-field' }, [ counter ])
		]));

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

		var sendBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-save',
			'click': function(ev) {
				ev.preventDefault();
				var currentModem = select ? select.value : configSection;
				self.sendMessage(textarea, encodingSelect, contact, currentModem,
					messagesArea, loadingDiv, sendBtn, select);
			}
		}, _('Send'));

		var clearBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-reset',
			'click': function(ev) {
				ev.preventDefault();
				textarea.value = '';
				textarea.dispatchEvent(new Event('input'));
			}
		}, _('Clear'));

		body.appendChild(E('div', { 'class': 'cbi-value' }, [
			E('label', { 'class': 'cbi-value-title' }, ''),
			E('div', { 'class': 'cbi-value-field' }, [
				E('div', { 'class': 'qmodem-btn-group' }, [ sendBtn, clearBtn ])
			])
		]));

		return fieldset;
	},

	sendMessage: function(textarea, encodingSelect, contact, configSection,
		messagesArea, loadingDiv, sendBtn, select) {
		var self = this;
		var message = textarea.value.trim();
		var encoding = encodingSelect.value;
		var recipient;
		try {
			recipient = this.replyAddress.recipient();
		} catch (err) {
			ui.addNotification(null, E('p', _(err.message)), 'error');
			return;
		}

		if (!message) {
			ui.addNotification(null, E('p', _('Please enter a message')), 'error');
			return;
		}

		sendBtn.disabled = true;
		sendBtn.textContent = _('Sending...');

		smsService.sendSms(configSection, recipient, message, encoding, self.replyRecipient || contact).then(function(result) {
			sendBtn.disabled = false;
			sendBtn.textContent = _('Send');

			if (result.error) {
				ui.addNotification(null, E('p', _('Failed to send SMS: ') + result.error), 'error');
				return;
			}

			if (result.success) {
				if (self.replyModem !== configSection) return;
				self.replyRecipient = result.recipient || recipient;
				ui.addNotification(null, E('p', _('Message sent successfully')), 'info');
				textarea.value = '';
				textarea.dispatchEvent(new Event('input'));

				var currentModem = select ? select.value : configSection;
				self.loadConversation(messagesArea, loadingDiv, currentModem, contact);
			}
		}).catch(function(err) {
			sendBtn.disabled = false;
			sendBtn.textContent = _('Send');
			ui.addNotification(null, E('p', _('Failed to send SMS: ') + err.message), 'error');
		});
	},

	loadConversation: function(messagesArea, loadingDiv, configSection, contact) {
		var self = this;

		smsService.getConversation(configSection, contact).then(function(result) {
			if (self.replyModem !== configSection) return;
			if (!result.error) {
				self.replyRecipient = result.contact || self.replyRecipient || contact;
				self.replyAddress.update();
			}
			if (result.messages && result.messages.length > 0) {
				var unreadIds = [];
				result.messages.forEach(function(msg) {
					if (msg.type === 'received' && msg.is_read === false) {
						if (msg.part_ids && msg.part_ids.length > 0) {
							unreadIds = unreadIds.concat(msg.part_ids);
						} else {
							unreadIds.push(msg.id);
						}
					}
				});
				if (unreadIds.length > 0) {
					smsService.markRead(configSection, unreadIds);
				}
			}

			if (result.messages && result.messages.length > 0) {
				var needsReSort = false;
				result.messages.forEach(function(msg) {
					if (msg.timestamp && msg.type) {
						var originalTimestamp = msg.timestamp;
						msg.timestamp = self.adjustTimestampForUtcOffset(msg.timestamp, msg.type);
						if (originalTimestamp !== msg.timestamp) {
							needsReSort = true;
						}
					}
				});
				if (needsReSort) {
					result.messages.sort(function(a, b) {
						return a.timestamp - b.timestamp;
					});
				}
			}

			if (loadingDiv && loadingDiv.parentNode) {
				dom.content(messagesArea, null);
			}

			if (result.error) {
				messagesArea.appendChild(E('div', { 'class': 'alert-message error' },
					_('Error loading messages: ') + result.error));
				return;
			}

			self.renderMessages(messagesArea, result.messages || [], configSection);
		}).catch(function(err) {
			if (loadingDiv && loadingDiv.parentNode) {
				dom.content(messagesArea, null);
			}
			messagesArea.appendChild(E('div', { 'class': 'alert-message error' },
				_('Failed to load messages: ') + err.message));
		});
	},

	pollConversation: function(messagesArea, configSection, contact) {
		var self = this;

		smsService.getConversation(configSection, contact).then(function(result) {
			if (self.replyModem !== configSection) return;
			if (!result.error && result.messages) {
				self.replyRecipient = result.contact || self.replyRecipient || contact;
				self.replyAddress.update();
				if (result.messages.length > 0) {
					var needsReSort = false;
					result.messages.forEach(function(msg) {
						if (msg.timestamp && msg.type) {
							var originalTimestamp = msg.timestamp;
							msg.timestamp = self.adjustTimestampForUtcOffset(msg.timestamp, msg.type);
							if (originalTimestamp !== msg.timestamp) {
								needsReSort = true;
							}
						}
					});
					if (needsReSort) {
						result.messages.sort(function(a, b) {
							return a.timestamp - b.timestamp;
						});
					}
				}
				self.renderMessages(messagesArea, result.messages, configSection);
			}
		}).catch(function(err) {
			console.error('Poll error:', err);
		});
	},

	renderMessages: function(messagesArea, messages, configSection) {
		dom.content(messagesArea, null);

		if (!messages || messages.length === 0) {
			messagesArea.appendChild(E('div', { 'class': 'alert-message info', 'style': 'margin: 0;' },
				_('No messages in this conversation')));
			return;
		}

		var messagesDiv = E('div', { 'class': 'sms-messages-list' });

		for (var i = 0; i < messages.length; i++) {
			var msg = messages[i];
			var isReceived = msg.type === 'received';
			var isSent = msg.type === 'sent';

			var bubbleClass = 'sms-message-bubble ' +
				(isReceived ? 'sms-message-received' : 'sms-message-sent');
			var bubble = E('div', { 'class': bubbleClass });

			bubble.appendChild(E('div', { 'class': 'sms-message-content' }, msg.content));

			var metaDiv = E('div', { 'class': 'sms-message-meta' }, [
				E('span', { 'class': 'sms-message-time' }, this.formatFullTimestamp(msg.timestamp))
			]);

			if (msg.multipart) {
				metaDiv.appendChild(E('span', { 'class': 'sms-message-info' }, _('Multi-part')));
			}

			if (msg.incomplete) {
				metaDiv.appendChild(E('span', { 'class': 'sms-message-warning' },
					_('Incomplete (part ') + msg.part + '/' + msg.total + ')'));
			}

			if (isSent && msg.is_success === false) {
				metaDiv.appendChild(E('span', {
					'class': 'sms-message-failed',
					'title': _('Failed to send')
				}, '✗ ' + _('Failed')));
			}

			metaDiv.appendChild(E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-remove sms-delete-btn',
				'click': L.bind(function(message, msgContact, ev) {
					ev.preventDefault();
					if (confirm(_('Delete this message?'))) {
						this.deleteMessage(configSection, message, msgContact, messagesArea);
					}
				}, this, msg, (isReceived ? msg.sender : msg.recipient))
			}, _('Delete')));

			bubble.appendChild(metaDiv);

			var wrapperClass = 'sms-message-wrapper ' +
				(isReceived ? 'sms-message-wrapper-left' : 'sms-message-wrapper-right');
			messagesDiv.appendChild(E('div', { 'class': wrapperClass }, bubble));
		}

		messagesArea.appendChild(messagesDiv);

		setTimeout(function() {
			messagesArea.scrollTop = messagesArea.scrollHeight;
		}, 100);
	},

	deleteMessage: function(configSection, message, contact, messagesArea) {
		var self = this;
		var idsToDelete = (message.part_ids && message.part_ids.length > 0)
			? message.part_ids
			: [message.id];

		smsService.deleteSms(configSection, message.type, idsToDelete).then(function(result) {
			if (result.error) {
				ui.addNotification(null, E('p', _('Failed to delete SMS: ') + result.error), 'error');
				return;
			}

			ui.addNotification(null, E('p', _('Message deleted')), 'info');
			var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
			dom.content(messagesArea, loading);
			self.loadConversation(messagesArea, loading, configSection, contact);
		}).catch(function(err) {
			ui.addNotification(null, E('p', _('Failed to delete SMS: ') + err.message), 'error');
		});
	},

	formatFullTimestamp: function(timestamp) {
		var date = new Date(timestamp * 1000);
		return String(date.getFullYear()) + '-' +
			String(date.getMonth() + 1).padStart(2, '0') + '-' +
			String(date.getDate()).padStart(2, '0') + ' ' +
			String(date.getHours()).padStart(2, '0') + ':' +
			String(date.getMinutes()).padStart(2, '0') + ':' +
			String(date.getSeconds()).padStart(2, '0');
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
