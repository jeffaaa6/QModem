'use strict';
'require view';
'require poll';
'require ui';
'require dom';
'require qmodem.sms as smsService';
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
		var self = this;
		var container = E('div', { 'class': 'cbi-map qmodem-page' });
		container.appendChild(E('h2', { 'name': 'content' }, _('SIM Card SMS Management')));
		container.appendChild(E('div', { 'class': 'cbi-map-descr' },
			_('View and delete SMS messages stored on SIM card. These are raw messages before being processed into conversations.')));

		modems = modems.filter(function(m) { return m.enabled; });

		if (modems.length === 0) {
			container.appendChild(E('div', { 'class': 'alert-message warning' },
				_('No modems configured or all modems are disabled.')));
			return container;
		}

		var select = E('select', {
			'class': 'cbi-input-select',
			'id': 'sms_sim_modem_selector'
		});
		modems.forEach(function(modem) {
			select.appendChild(E('option', { 'value': modem.id }, modem.name));
		});

		var contentArea = E('div', { 'id': 'sms-sim-content' });
		var currentMessages = [];

		var refreshBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-action',
			'click': function(ev) {
				ev.preventDefault();
				var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
				dom.content(contentArea, loading);
				self.loadSimSmsList(contentArea, loading, select.value, function(msgs) {
					currentMessages = msgs;
					deleteAllBtn.style.display = msgs.length > 0 ? '' : 'none';
				});
			}
		}, _('Refresh'));

		var deleteAllBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-remove',
			'style': 'display: none;',
			'click': function(ev) {
				ev.preventDefault();
				self.handleDeleteAllSimSms(select.value, currentMessages, contentArea);
			}
		}, _('Delete All'));

		container.appendChild(E('fieldset', { 'class': 'cbi-section' }, [
			E('div', { 'class': 'qmodem-toolbar' }, [
				E('div', { 'class': 'qmodem-toolbar-main' }, [
					E('label', { 'class': 'qmodem-toolbar-label', 'for': 'sms_sim_modem_selector' }, _('Modem Name')),
					select
				]),
				E('div', { 'class': 'qmodem-btn-group' }, [ refreshBtn, deleteAllBtn ])
			])
		]));

		container.appendChild(contentArea);

		var loadingDiv = E('div', { 'class': 'spinning' }, _('Loading...'));
		contentArea.appendChild(loadingDiv);

		var onMessagesLoaded = function(msgs) {
			currentMessages = msgs || [];
			deleteAllBtn.style.display = currentMessages.length > 0 ? '' : 'none';
		};
		this._onMessagesLoaded = onMessagesLoaded;

		this.loadSimSmsList(contentArea, loadingDiv, select.value, onMessagesLoaded);

		select.addEventListener('change', function() {
			var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
			dom.content(contentArea, loading);
			self.loadSimSmsList(contentArea, loading, select.value, onMessagesLoaded);
		});

		poll.add(function() {
			self.pollSimSmsList(contentArea, select.value, onMessagesLoaded);
		}, 10);

		return container;
	},

	loadSimSmsList: function(contentArea, loadingDiv, configSection, onLoaded) {
		var self = this;

		smsService.getSimSms(configSection).then(function(result) {
			if (loadingDiv && loadingDiv.parentNode) {
				dom.content(contentArea, null);
			}

			if (result.error) {
				if (onLoaded) onLoaded([]);
				contentArea.appendChild(E('div', { 'class': 'alert-message error' },
					_('Error loading SIM SMS: ') + result.error));
				return;
			}

			var msgs = result.messages || [];
			if (onLoaded) onLoaded(msgs);
			self.renderSimSmsList(contentArea, msgs, configSection);
		}).catch(function(err) {
			if (loadingDiv && loadingDiv.parentNode) {
				dom.content(contentArea, null);
			}
			if (onLoaded) onLoaded([]);
			contentArea.appendChild(E('div', { 'class': 'alert-message error' },
				_('Failed to load SIM SMS: ') + err.message));
		});
	},

	pollSimSmsList: function(contentArea, configSection, onLoaded) {
		var self = this;

		smsService.getSimSms(configSection).then(function(result) {
			if (!result.error && result.messages) {
				if (onLoaded) onLoaded(result.messages);
				self.renderSimSmsList(contentArea, result.messages, configSection);
			}
		}).catch(function(err) {
			console.error('Poll error:', err);
		});
	},

	renderSimSmsList: function(contentArea, messages, configSection) {
		var self = this;
		dom.content(contentArea, null);

		var count = messages ? messages.length : 0;
		var listFieldset = E('fieldset', { 'class': 'cbi-section' }, [
			E('h3', { 'class': 'qmodem-card-title' }, [
				E('span', {}, _('SMS Messages on SIM Card')),
				E('span', { 'class': 'qmodem-pill qmodem-pill-info' }, _('Total Messages') + ': ' + String(count))
			])
		]);

		if (count === 0) {
			listFieldset.appendChild(E('div', { 'class': 'qmodem-section-body' }, [
				E('div', { 'class': 'alert-message info', 'style': 'margin: 0;' }, _('No messages found on SIM card'))
			]));
			contentArea.appendChild(listFieldset);
			return;
		}

		var table = E('table', { 'class': 'table cbi-section-table' }, [
			E('thead', {}, [
				E('tr', { 'class': 'tr cbi-section-table-titles' }, [
					E('th', { 'class': 'th left', 'style': 'width: 6%' }, _('Index')),
					E('th', { 'class': 'th left', 'style': 'width: 16%' }, _('Sender')),
					E('th', { 'class': 'th left', 'style': 'width: 16%' }, _('Time')),
					E('th', { 'class': 'th left', 'style': 'width: 44%' }, _('Content')),
					E('th', { 'class': 'th left', 'style': 'width: 10%' }, _('Type')),
					E('th', { 'class': 'th right', 'style': 'width: 8%' }, _('Actions'))
				])
			])
		]);

		var tbody = E('tbody', {});
		for (var i = 0; i < messages.length; i++) {
			var msg = messages[i];
			var index = msg.index != null ? String(msg.index) : '-';
			var sender = smsService.formatPhoneNumber(msg.sender || '-');
			var time = msg.timestamp ? smsService.formatTimestamp(msg.timestamp) : '-';
			var content = smsService.truncateMessage(msg.content || msg.sms_text || '', 80);
			var type = (msg.reference && msg.total > 1)
				? (_('Part') + ' ' + (msg.part || '?') + '/' + (msg.total || '?'))
				: _('Single');

			var deleteBtn = E('button', {
				'type': 'button',
				'class': 'btn cbi-button cbi-button-remove',
				'click': L.bind(function(idx) {
					self.handleDeleteSimSms(configSection, idx, contentArea);
				}, this, msg.index)
			}, _('Delete'));

			tbody.appendChild(E('tr', { 'class': 'tr cbi-section-table-row' }, [
				E('td', { 'class': 'td left' }, index),
				E('td', { 'class': 'td left' }, sender),
				E('td', { 'class': 'td left' }, time),
				E('td', { 'class': 'td left', 'style': 'word-break: break-word;' }, content),
				E('td', { 'class': 'td left' }, type),
				E('td', { 'class': 'td right' }, deleteBtn)
			]));
		}

		table.appendChild(tbody);
		listFieldset.appendChild(table);
		contentArea.appendChild(listFieldset);
	},

	handleDeleteSimSms: function(configSection, index, contentArea) {
		var self = this;

		if (index == null) {
			ui.addNotification(null, E('p', _('Invalid message index')), 'error');
			return;
		}

		ui.showModal(_('Confirm Delete'), [
			E('p', _('Are you sure you want to delete this message from SIM card?')),
			E('div', { 'class': 'right' }, [
				E('button', {
					'class': 'cbi-button cbi-button-neutral',
					'click': function() { ui.hideModal(); }
				}, _('Cancel')),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-negative',
					'click': function() {
						ui.hideModal();
						ui.showModal(_('Deleting...'), E('div', { 'class': 'spinning' }, _('Deleting message...')));

						smsService.deleteSimSms(configSection, index).then(function(result) {
							ui.hideModal();
							if (result.error) {
								ui.addNotification(null, E('p', _('Failed to delete SMS: ') + result.error), 'error');
								return;
							}
							if (result.success) {
								ui.addNotification(null, E('p', _('Message deleted successfully')), 'info');
								var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
								dom.content(contentArea, loading);
								self.loadSimSmsList(contentArea, loading, configSection, self._onMessagesLoaded);
							} else {
								ui.addNotification(null, E('p', _('Failed to delete message')), 'error');
							}
						}).catch(function(err) {
							ui.hideModal();
							ui.addNotification(null, E('p', _('Error deleting SMS: ') + err.message), 'error');
						});
					}
				}, _('Delete'))
			])
		]);
	},

	handleDeleteAllSimSms: function(configSection, messages, contentArea) {
		var self = this;

		if (!messages || messages.length === 0) {
			ui.addNotification(null, E('p', _('No messages to delete')), 'info');
			return;
		}

		ui.showModal(_('Confirm Delete All'), [
			E('p', _('Are you sure you want to delete ALL %d messages from SIM card? This action cannot be undone.').format(messages.length)),
			E('div', { 'class': 'right' }, [
				E('button', {
					'class': 'cbi-button cbi-button-neutral',
					'click': function() { ui.hideModal(); }
				}, _('Cancel')),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-negative',
					'click': function() {
						ui.hideModal();
						ui.showModal(_('Deleting...'), E('div', { 'class': 'spinning' },
							_('Deleting all messages... This may take a while.')));

						var deletePromises = [];
						for (var i = 0; i < messages.length; i++) {
							if (messages[i].index != null) {
								deletePromises.push(smsService.deleteSimSms(configSection, messages[i].index));
							}
						}

						Promise.all(deletePromises).then(function(results) {
							ui.hideModal();
							var successCount = 0;
							var failCount = 0;
							for (var i = 0; i < results.length; i++) {
								if (results[i].success) successCount++;
								else failCount++;
							}

							if (failCount === 0) {
								ui.addNotification(null, E('p', _('All %d messages deleted successfully').format(successCount)), 'info');
							} else {
								ui.addNotification(null, E('p', _('%d messages deleted, %d failed').format(successCount, failCount)), 'warning');
							}

							var loading = E('div', { 'class': 'spinning' }, _('Loading...'));
							dom.content(contentArea, loading);
							self.loadSimSmsList(contentArea, loading, configSection, self._onMessagesLoaded);
						}).catch(function(err) {
							ui.hideModal();
							ui.addNotification(null, E('p', _('Error deleting messages: ') + err.message), 'error');
						});
					}
				}, _('Delete All'))
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
