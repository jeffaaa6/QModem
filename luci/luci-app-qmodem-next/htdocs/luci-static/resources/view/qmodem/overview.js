'use strict';
'require view';
'require poll';
'require ui';
'require dom';
'require uci';
'require qmodem.qmodem as qmodem';

// 幂等加载 QModem 样式表，避免重复插入
if (!document.getElementById('qmodem-next-css')) {
	document.head.appendChild(E('link', {
		'id': 'qmodem-next-css',
		'rel': 'stylesheet',
		'type': 'text/css',
		'href': L.resource('qmodem/qmodem-next.css')
	}));
}

// 检查主题是否提供 .cbi-progressbar
function hasCssClass(className) {
	var styleSheets = document.styleSheets;
	for (var i = 0; i < styleSheets.length; i++) {
		try {
			var rules = styleSheets[i].cssRules || styleSheets[i].rules;
			if (rules) {
				for (var j = 0; j < rules.length; j++) {
					if (rules[j].selectorText && rules[j].selectorText.indexOf(className) !== -1) {
						return true;
					}
				}
			}
		} catch(e) {
			// Cross-origin stylesheet, skip
		}
	}
	return false;
}

var progressbar_className = hasCssClass('.cbi-progressbar') ? 'cbi-progressbar' : 'compat-progressbar';

function formatSignalNumber(raw) {
	var n = parseFloat(raw);
	if (!isFinite(n))
		return String(raw);
	var rounded = Math.round(n * 10) / 10;
	if (rounded === 0)
		rounded = 0;
	return String(rounded);
}

// LuciTable：渲染单个模组信息分组卡片
var LuciTable = function() {
	this.rows = [];
	this.tbody = null;
	this.fieldset = null;
	this.header = null;
	this.dragHandle = null;
	this.titleText = null;
	this.initTable();
};

LuciTable.prototype = {
	initTable: function() {
		this.fieldset = E('fieldset', { 'class': 'cbi-section qmodem-info-card' });
		this.dragHandle = E('span', {
			'class': 'qmodem-drag-handle',
			'aria-hidden': 'true'
		}, '⋮⋮');
		this.titleText = E('span', { 'class': 'qmodem-card-header-text' });
		var collapseIcon = E('span', {
			'class': 'qmodem-collapse-icon',
			'aria-hidden': 'true'
		});
		this.header = E('h3', { 'class': 'qmodem-card-header' }, [
			this.dragHandle,
			this.titleText,
			collapseIcon
		]);
		var table = E('table', { 'class': 'table' });
		this.tbody = E('tbody', { 'style': 'width: 100%' });

		table.appendChild(this.tbody);
		this.fieldset.appendChild(this.header);
		this.fieldset.appendChild(table);
	},

	setTitle: function(className) {
		this.fieldset.dataset.className = className;
		this.titleText.textContent = _(className);
	},

	newTr: function(data, index) {
		var type = data.type;
		switch (type) {
			case 'plain_text': {
				var key = data.key;
				var value = data.value;
				var full_name = data.full_name || key;
				var extra_info = data.extra_info;

				var translatedName = _(full_name);
				var displayName = extra_info ? translatedName + ' (' + extra_info + ')' : translatedName;

				this.rows[index].left.textContent = displayName;
				this.rows[index].right.textContent = value;

				if (value == null || value === '') {
					this.rows[index].row.style.display = 'none';
				} else {
					this.rows[index].row.style.display = '';
				}
				break;
			}

			case 'progress_bar': {
				var pbKey = data.key;
				var pbFullName = data.full_name || pbKey;
				var pbExtra = data.extra_info;
				var numVal = parseFloat(data.value);
				var min = parseFloat(data.min_value);
				var max = parseFloat(data.max_value);
				var unit = data.unit || '';
				var percentage = (max !== min) ? ((numVal - min) / (max - min)) * 100 : 0;

				if (!isFinite(percentage)) percentage = 0;
				percentage = Math.max(0, Math.min(100, percentage));

				var pcRounded = Math.floor(percentage);
				var unitStr = unit ? (' ' + unit) : '';
				var title = formatSignalNumber(data.value) + ' / ' + formatSignalNumber(data.max_value) + unitStr + ' (' + pcRounded + '%)';

				var pbTranslated = _(pbFullName);
				var pbDisplay = pbExtra ? pbTranslated + ' (' + pbExtra + ')' : pbTranslated;

				this.rows[index].left.textContent = pbDisplay;

				var progress_bar = E('div', {
					'class': progressbar_className,
					'title': title
				});
				var progress_bar_bar = E('div', { 'style': 'width:' + percentage.toFixed(2) + '%' });
				progress_bar.appendChild(progress_bar_bar);

				dom.content(this.rows[index].right, progress_bar);
				this.rows[index].row.style.display = '';
				break;
			}
		}
	},

	setData: function(value) {
		if (value == null) return;

		if (Array.isArray(value)) {
			this.setArrayData(value);
		} else {
			this.setObjectData(value);
		}
	},

	setArrayData: function(value) {
		var row_length = this.rows.length;
		var value_length = value.length;

		if (row_length < value_length) {
			for (var i = row_length; i < value_length; i++) {
				var row = E('tr', { 'class': 'tr' });
				var cell_left = E('td', { 'class': 'td left', 'width': '33%' });
				var cell_right = E('td', { 'class': 'td left' });
				row.appendChild(cell_left);
				row.appendChild(cell_right);
				this.tbody.appendChild(row);

				this.rows.push({
					row: row,
					left: cell_left,
					right: cell_right
				});
			}
		} else if (row_length > value_length) {
			for (var j = value_length; j < row_length; j++) {
				this.tbody.removeChild(this.rows[j].row);
			}
			this.rows = this.rows.slice(0, value_length);
		}

		for (var k = 0; k < value.length; k++) {
			this.newTr(value[k], k);
		}
	},

	setObjectData: function(value) {
		var keys = Object.keys(value);
		var row_length = this.rows.length;
		var value_length = keys.length;

		if (row_length < value_length) {
			for (var i = row_length; i < value_length; i++) {
				var row = E('tr', { 'class': 'tr' });
				var cell_left = E('td', { 'class': 'td left', 'width': '33%' });
				var cell_right = E('td', { 'class': 'td left' });
				row.appendChild(cell_left);
				row.appendChild(cell_right);
				this.tbody.appendChild(row);

				this.rows.push({
					row: row,
					left: cell_left,
					right: cell_right
				});
			}
		} else if (row_length > value_length) {
			for (var j = value_length; j < row_length; j++) {
				this.tbody.removeChild(this.rows[j].row);
			}
			this.rows = this.rows.slice(0, value_length);
		}

		for (var k = 0; k < keys.length; k++) {
			this.rows[k].left.textContent = keys[k];
			this.rows[k].right.textContent = value[keys[k]];
		}
	}
};

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('qmodem')
		]);
	},

	getModemList: function() {
		var modems = [];
		var sections = uci.sections('qmodem', 'modem-device');

		sections.forEach(function(section) {
			if (section.state !== 'disabled' && section.at_port) {
				var name = section.name ? section.name.toUpperCase() : 'Unknown';
				var displayName = section.alias ? section.alias + ' (' + name + ')' : name;

				modems.push({
					id: section['.name'],
					name: displayName,
					at_port: section.at_port
				});
			}
		});

		return modems;
	},

	getSectionOrder: function(modemId) {
		var key = 'qmodem_section_order_' + modemId;
		try {
			var order = localStorage.getItem(key);
			return order ? JSON.parse(order) : [];
		} catch(e) {
			return [];
		}
	},

	saveSectionOrder: function(modemId, order) {
		var key = 'qmodem_section_order_' + modemId;
		try {
			localStorage.setItem(key, JSON.stringify(order));
		} catch(e) {}
	},

	getCollapsedState: function(modemId, className) {
		var key = 'qmodem_collapsed_' + modemId + '_' + className;
		return localStorage.getItem(key) === 'true';
	},

	saveCollapsedState: function(modemId, className, isCollapsed) {
		var key = 'qmodem_collapsed_' + modemId + '_' + className;
		try {
			localStorage.setItem(key, isCollapsed ? 'true' : 'false');
		} catch(e) {}
	},

	// 绑定折叠与手柄拖拽排序事件（仅从手柄发起拖拽，不干扰表格内划选复制）
	attachSectionHandlers: function(tableObj, className, modemId, infoContainer) {
		var self = this;
		var fieldset = tableObj.fieldset;
		var header = tableObj.header;
		var handle = tableObj.dragHandle;

		header.addEventListener('click', function(e) {
			if (fieldset.classList.contains('dragging'))
				return;
			if (e.target === handle || handle.contains(e.target))
				return;
			fieldset.classList.toggle('collapsed');
			self.saveCollapsedState(modemId, className, fieldset.classList.contains('collapsed'));
		});

		handle.addEventListener('mousedown', function() {
			fieldset.setAttribute('draggable', 'true');
		});
		handle.addEventListener('mouseup', function() {
			fieldset.removeAttribute('draggable');
		});

		fieldset.addEventListener('dragstart', function(e) {
			fieldset.classList.add('dragging');
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', className);
		});

		fieldset.addEventListener('dragend', function() {
			fieldset.classList.remove('dragging');
			fieldset.removeAttribute('draggable');
			infoContainer.querySelectorAll('.qmodem-info-card').forEach(function(section) {
				section.classList.remove('drag-over');
			});
		});

		fieldset.addEventListener('dragover', function(e) {
			e.preventDefault();
			e.dataTransfer.dropEffect = 'move';
			var draggingElement = infoContainer.querySelector('.dragging');
			if (draggingElement && draggingElement !== fieldset) {
				fieldset.classList.add('drag-over');
			}
		});

		fieldset.addEventListener('dragleave', function() {
			fieldset.classList.remove('drag-over');
		});

		fieldset.addEventListener('drop', function(e) {
			e.preventDefault();
			fieldset.classList.remove('drag-over');

			var draggedClassName = e.dataTransfer.getData('text/plain');
			if (!draggedClassName || draggedClassName === className) {
				return;
			}

			var draggedSection = infoContainer.querySelector('.dragging');
			if (draggedSection) {
				infoContainer.insertBefore(draggedSection, fieldset);
			}

			// 按原始 className 持久化排序，避免中文翻译导致刷新失效
			var newOrder = Array.from(infoContainer.querySelectorAll('.qmodem-info-card'))
				.map(function(section) { return section.dataset.className || ''; })
				.filter(function(name) { return name !== ''; });

			self.saveSectionOrder(modemId, newOrder);
		});
	},

	updateModemInfo: function(modemId, tables_map, infoContainer, updateTimeElement, copyrightElement, warningElement) {
		var self = this;

		if (this._updating)
			return;
		this._updating = true;

		if (Object.keys(tables_map).length === 0) {
			dom.content(infoContainer, E('div', { 'class': 'spinning' }, _('Loading modem information...')));
		}

		Promise.all([
			qmodem.getBaseInfo(modemId),
			qmodem.getSimInfo(modemId),
			qmodem.getNetworkInfo(modemId),
			qmodem.getCellInfo(modemId),
			qmodem.getCopyright(modemId)
		]).then(function(results) {
			var all_info = [];
			for (var i = 0; i < results.length - 1; i++) {
				if (results[i] && results[i].modem_info) {
					all_info = all_info.concat(results[i].modem_info);
				}
			}

			var copyrightData = results[results.length - 1];
			if (copyrightElement && copyrightData && copyrightData.copyright) {
				var copyrightInfo = copyrightData.copyright;
				var copyrightText = [];
				for (var key in copyrightInfo) {
					copyrightText.push(_(key) + ': ' + copyrightInfo[key]);
				}
				copyrightElement.textContent = copyrightText.join(' · ');
				copyrightElement.style.display = '';
			} else if (copyrightElement) {
				copyrightElement.style.display = 'none';
			}

			var grouped = {};
			var warnings = [];
			all_info.forEach(function(entry) {
				if (entry.type === 'warning_message') {
					warnings.push(entry);
					return;
				}
				var className = entry['class'] || 'General';
				if (!grouped[className]) {
					grouped[className] = [];
				}
				grouped[className].push(entry);
			});

			if (warningElement) {
				if (warnings.length > 0) {
					var nodes = warnings.map(function(w) {
						var fullName = w.full_name || w.key || '';
						var text = w.extra_info
							? _(fullName) + ' (' + w.extra_info + ') ' + (w.value || '')
							: _(fullName) + (w.value ? ' ' + w.value : '');
						return E('p', { 'style': 'margin: 0.2rem 0;' }, text);
					});
					dom.content(warningElement, nodes);
					warningElement.style.display = '';
				} else {
					dom.content(warningElement, []);
					warningElement.style.display = 'none';
				}
			}

			var loadingDiv = infoContainer.querySelector('.spinning');
			if (loadingDiv) {
				infoContainer.removeChild(loadingDiv);
			}

			for (var existingClass in tables_map) {
				if (!grouped[existingClass]) {
					if (tables_map[existingClass].fieldset.parentNode) {
						infoContainer.removeChild(tables_map[existingClass].fieldset);
					}
					delete tables_map[existingClass];
				}
			}

			var sectionOrder = self.getSectionOrder(modemId);
			var orderedClasses = [];

			sectionOrder.forEach(function(className) {
				if (grouped[className]) {
					orderedClasses.push(className);
				}
			});

			for (var cn in grouped) {
				if (orderedClasses.indexOf(cn) === -1) {
					orderedClasses.push(cn);
				}
			}

			orderedClasses.forEach(function(className) {
				if (!tables_map[className]) {
					tables_map[className] = new LuciTable();
					infoContainer.appendChild(tables_map[className].fieldset);
					self.attachSectionHandlers(tables_map[className], className, modemId, infoContainer);
				}
				tables_map[className].setTitle(className);
				tables_map[className].setData(grouped[className]);

				if (self.getCollapsedState(modemId, className)) {
					tables_map[className].fieldset.classList.add('collapsed');
				} else {
					tables_map[className].fieldset.classList.remove('collapsed');
				}
			});

			if (updateTimeElement) {
				var now = new Date();
				var timeStr = now.getFullYear() + '-' +
					String(now.getMonth() + 1).padStart(2, '0') + '-' +
					String(now.getDate()).padStart(2, '0') + ' ' +
					String(now.getHours()).padStart(2, '0') + ':' +
					String(now.getMinutes()).padStart(2, '0') + ':' +
					String(now.getSeconds()).padStart(2, '0');
				updateTimeElement.textContent = _('Last update') + ': ' + timeStr;
			}
		}).catch(function(e) {
			console.error('Error fetching modem info:', e);
			dom.content(infoContainer, E('div', { 'class': 'alert-message warning' },
				_('Error loading modem information: %s').format(e.message)));
		}).finally(function() {
			self._updating = false;
		});
	},

	render: function() {
		var self = this;
		var modems = this.getModemList();

		if (modems.length === 0) {
			return E('div', { 'class': 'cbi-map qmodem-page' }, [
				E('h2', {}, _('Overview')),
				E('div', { 'class': 'alert-message warning' },
					_('No modems configured or all modems are disabled.'))
			]);
		}

		var container = E('div', { 'class': 'cbi-map qmodem-page qmodem-overview-page' });
		container.appendChild(E('h2', {}, _('Overview')));

		// 顶部工具栏：左侧模组选择 + 右侧最后更新时间
		var select = E('select', {
			'class': 'cbi-input-select',
			'id': 'modem_selector'
		});
		modems.forEach(function(modem) {
			select.appendChild(E('option', { 'value': modem.id }, modem.name));
		});

		var updateTimeDiv = E('span', {
			'id': 'update_time_display'
		}, _('Last update') + ': -');

		var selectorSection = E('fieldset', { 'class': 'cbi-section' }, [
			E('div', { 'class': 'qmodem-toolbar' }, [
				E('div', { 'class': 'qmodem-toolbar-main' }, [
					E('label', { 'class': 'qmodem-toolbar-label', 'for': 'modem_selector' }, _('Modem Name')),
					select
				]),
				E('div', { 'class': 'qmodem-toolbar-meta' }, [
					updateTimeDiv
				])
			])
		]);
		container.appendChild(selectorSection);

		// 告警提示条
		var warningDiv = E('div', {
			'class': 'alert-message warning',
			'role': 'status',
			'style': 'display: none;'
		});
		container.appendChild(warningDiv);

		// 信息分组卡片区
		var infoContainer = E('div', { 'id': 'modem_info_container' });
		container.appendChild(infoContainer);

		// 版权信息低调放在底部
		var copyrightDiv = E('div', {
			'class': 'qmodem-copyright',
			'style': 'display: none;'
		});
		container.appendChild(copyrightDiv);

		var tables_map = {};

		var updateInfo = function(clearTables) {
			var selectedModem = select.value;

			if (clearTables) {
				self._updating = false;
				for (var className in tables_map) {
					if (tables_map[className].fieldset.parentNode) {
						infoContainer.removeChild(tables_map[className].fieldset);
					}
				}
				tables_map = {};
			}

			self.updateModemInfo(selectedModem, tables_map, infoContainer, updateTimeDiv, copyrightDiv, warningDiv);
		};

		select.addEventListener('change', function() {
			updateInfo(true);
		});

		updateInfo(false);

		poll.add(function() {
			var selectedModem = select.value;
			self.updateModemInfo(selectedModem, tables_map, infoContainer, updateTimeDiv, copyrightDiv, warningDiv);
		}, 10);

		return container;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
