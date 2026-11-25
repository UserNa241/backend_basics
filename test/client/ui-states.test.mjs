// test/client/ui-states.test.mjs
//
// S7 Build 2 — Tests for the UI state manager.
//
// Uses mock element objects as the seam (the same way the network
// adapter tests use a mock fetch). Each mock element has the same
// properties a real DOM element would: .hidden, .textContent,
// .innerHTML, .className, and .appendChild(). A mock document
// provides .createElement() for rendering header list items.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createUiStateManager } from '../../src/client/ui-states.mjs';

// ---------------------------------------------------------------------------
// Mock elements — stand in for real DOM elements
// ---------------------------------------------------------------------------

/**
 * Creates a mock element with the properties the state manager
 * reads and writes: hidden, textContent, innerHTML, className,
 * and appendChild.
 */
function mockElement() {
    return {
        hidden: true,
        textContent: '',
        innerHTML: '',
        className: '',
        children: [],
        appendChild(child) {
            this.children.push(child);
        },
    };
}

/**
 * Creates a mock document with a createElement method that returns
 * a mock element (for building header list items in showReady).
 */
function mockDocument() {
    return {
        createElement() {
            return mockElement();
        },
    };
}

/**
 * Creates a full set of mock elements matching the element contract
 * of createUiStateManager. Also sets up the global document mock
 * so showReady's document.createElement calls work.
 */
function createMockElements() {
    const elements = {
        loadingEl: mockElement(),
        dataEl: mockElement(),
        emptyEl: mockElement(),
        errorEl: mockElement(),
        staleEl: mockElement(),
        staleTextEl: mockElement(),
        statusCodeEl: mockElement(),
        statusTextEl: mockElement(),
        headersSectionEl: mockElement(),
        headersListEl: mockElement(),
        responseBodyEl: mockElement(),
        errorMessageEl: mockElement(),
        errorRequestIdEl: mockElement(),
    };

    // Provide the mock document globally for showReady
    globalThis.document = mockDocument();

    return elements;
}

/**
 * Helper: checks that exactly one state container is visible.
 */
function assertOnlyOneVisible(elements, expectedVisible) {
    const containers = [
        elements.loadingEl,
        elements.dataEl,
        elements.emptyEl,
        elements.errorEl,
    ];

    for (const el of containers) {
        if (el === expectedVisible) {
            assert.equal(el.hidden, false, 'Expected this state to be visible');
        } else {
            assert.equal(el.hidden, true, 'Expected this state to be hidden');
        }
    }
}

// ---------------------------------------------------------------------------
// showLoading
// ---------------------------------------------------------------------------

test('showLoading shows the loading state and hides all others', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showLoading();

    assertOnlyOneVisible(elements, elements.loadingEl);
    assert.equal(elements.staleEl.hidden, true, 'Stale indicator should be hidden');
});

// ---------------------------------------------------------------------------
// showReady
// ---------------------------------------------------------------------------

test('showReady shows the data state and hides all others', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showReady({
        status: 200,
        statusText: 'OK',
        headers: [],
        data: { id: 'task-1' },
    });

    assertOnlyOneVisible(elements, elements.dataEl);
});

test('showReady renders the status code and status text', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showReady({
        status: 200,
        statusText: 'OK',
        headers: [],
        data: {},
    });

    assert.equal(elements.statusCodeEl.textContent, '200');
    assert.equal(elements.statusCodeEl.className, 'status-code success');
    assert.equal(elements.statusTextEl.textContent, 'OK');
});

test('showReady colors the status code red for 4xx+', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showReady({
        status: 404,
        statusText: 'Not Found',
        headers: [],
        data: {},
    });

    assert.equal(elements.statusCodeEl.textContent, '404');
    assert.equal(elements.statusCodeEl.className, 'status-code error');
});

test('showReady shows headers when available', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showReady({
        status: 200,
        statusText: 'OK',
        headers: [['Content-Type', 'application/json'], ['X-Request-Id', 'abc-123']],
        data: {},
    });

    assert.equal(elements.headersSectionEl.hidden, false, 'Headers section should be visible');
    assert.equal(elements.headersListEl.children.length, 2, 'Should have 2 header items');
    assert.equal(elements.headersListEl.children[0].children[0].textContent, 'Content-Type');
    assert.equal(elements.headersListEl.children[0].children[1].textContent, 'application/json');
    assert.equal(elements.headersListEl.children[1].children[0].textContent, 'X-Request-Id');
    assert.equal(elements.headersListEl.children[1].children[1].textContent, 'abc-123');
});

test('showReady hides headers section when no headers are available', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showReady({
        status: 200,
        statusText: 'OK',
        headers: [],
        data: {},
    });

    assert.equal(elements.headersSectionEl.hidden, true, 'Headers section should be hidden');
});

test('showReady formats object data as JSON', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showReady({
        status: 200,
        statusText: 'OK',
        headers: [],
        data: { id: 'task-1', title: 'Read chapter' },
    });

    assert.match(elements.responseBodyEl.textContent, /"id": "task-1"/);
    assert.match(elements.responseBodyEl.textContent, /"title": "Read chapter"/);
});

test('showReady shows raw string data as-is', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showReady({
        status: 200,
        statusText: 'OK',
        headers: [],
        data: 'plain text response',
    });

    assert.equal(elements.responseBodyEl.textContent, 'plain text response');
});

test('showReady shows "(no body)" when data is null', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showReady({
        status: 204,
        statusText: 'No Content',
        headers: [],
        data: null,
    });

    assert.equal(elements.responseBodyEl.textContent, '(no body)');
});

// ---------------------------------------------------------------------------
// showEmpty
// ---------------------------------------------------------------------------

test('showEmpty shows the empty state and hides all others', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showEmpty();

    assertOnlyOneVisible(elements, elements.emptyEl);
});

// ---------------------------------------------------------------------------
// showError
// ---------------------------------------------------------------------------

test('showError shows the error state and hides all others', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showError({
        error: {
            status: 500,
            code: 'server_error',
            message: 'Something broke.',
        },
        requestId: 'req-xyz',
    });

    assertOnlyOneVisible(elements, elements.errorEl);
    assert.equal(elements.errorMessageEl.textContent, 'Something broke.');
    assert.equal(elements.errorRequestIdEl.textContent, 'Request ID: req-xyz');
});

// ---------------------------------------------------------------------------
// showStale / hideStale
// ---------------------------------------------------------------------------

test('showStale shows the stale indicator with the given message', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showStale('Refreshing...');

    assert.equal(elements.staleEl.hidden, false);
    assert.equal(elements.staleTextEl.textContent, 'Refreshing...');
});

test('hideStale hides the stale indicator', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showStale('Refreshing...');
    ui.hideStale();

    assert.equal(elements.staleEl.hidden, true);
});

// ---------------------------------------------------------------------------
// State transitions — calling a new state hides the previous one
// ---------------------------------------------------------------------------

test('transitioning from loading to ready hides loading and shows data', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showLoading();
    assert.equal(elements.loadingEl.hidden, false);

    ui.showReady({
        status: 200,
        statusText: 'OK',
        headers: [],
        data: {},
    });

    assert.equal(elements.loadingEl.hidden, true, 'Loading should be hidden after transition');
    assert.equal(elements.dataEl.hidden, false, 'Data should be visible after transition');
});

test('transitioning from ready to error hides data and shows error', () => {
    const elements = createMockElements();
    const ui = createUiStateManager(elements);

    ui.showReady({
        status: 200,
        statusText: 'OK',
        headers: [],
        data: {},
    });

    ui.showError({
        error: { status: 500, code: 'server_error', message: 'Broken.' },
        requestId: 'req-1',
    });

    assert.equal(elements.dataEl.hidden, true, 'Data should be hidden after error');
    assert.equal(elements.errorEl.hidden, false, 'Error should be visible');
});
