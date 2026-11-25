// src/client/ui-states.mjs
//
// S7 Build 2 — The UI state manager.
//
// This module encapsulates the five UI states from Lesson 4:
// loading, empty, ready, error, and stale.
//
// It takes DOM element references and manages showing/hiding
// the correct state. Only one state container is visible at a
// time, except the stale indicator which appears ABOVE the
// response when a refresh is in progress or has failed.
//
// The element contract: the factory receives an object with
// element references. In a real browser these are DOM elements
// (with .hidden, .textContent, .innerHTML, and DOM methods).
// In tests they can be mock objects with the same properties —
// this is the seam.

/**
 * Creates a UI state manager.
 *
 * @param {object} elements - DOM element references for the
 *   request and response panel.
 * @param {object} elements.loadingEl - Loading state container.
 * @param {object} elements.dataEl - Data (ready) state container.
 * @param {object} elements.emptyEl - Empty state container.
 * @param {object} elements.errorEl - Error state container.
 * @param {object} elements.staleEl - Stale indicator element.
 * @param {object} elements.staleTextEl - Stale indicator text element.
 * @param {object} elements.statusCodeEl - Status code element (in data state).
 * @param {object} elements.statusTextEl - Status text element (in data state).
 * @param {object} elements.headersSectionEl - Headers section (in data state).
 * @param {object} elements.headersListEl - Headers list (in data state).
 * @param {object} elements.responseBodyEl - Response body element (in data state).
 * @param {object} elements.errorMessageEl - Error message element (in error state).
 * @param {object} elements.errorRequestIdEl - Error request ID element (in error state).
 *
 * @returns {object} A state manager with methods for each state.
 */
export function createUiStateManager(elements) {
    const {
        loadingEl,
        dataEl,
        emptyEl,
        errorEl,
        staleEl,
        staleTextEl,
        statusCodeEl,
        statusTextEl,
        headersSectionEl,
        headersListEl,
        responseBodyEl,
        errorMessageEl,
        errorRequestIdEl,
    } = elements;

    /**
     * Hides all state containers and the stale indicator.
     * Called before showing a new state.
     */
    function hideAllStates() {
        loadingEl.hidden = true;
        dataEl.hidden = true;
        emptyEl.hidden = true;
        errorEl.hidden = true;
        staleEl.hidden = true;
    }

    /**
     * State 1: Loading — show the spinner, hide everything else.
     */
    function showLoading() {
        hideAllStates();
        loadingEl.hidden = false;
    }

    /**
     * State 3: Ready — show the response.
     * Renders the status code, status text, headers, and body.
     *
     * @param {object} result - The adapter success result:
     *   { ok: true, data, status, statusText, headers, requestId }
     */
    function showReady(result) {
        hideAllStates();
        dataEl.hidden = false;

        // Status code — color green for 2xx/3xx, red for 4xx+
        statusCodeEl.textContent = String(result.status);
        statusCodeEl.className =
            'status-code ' + (result.status < 400 ? 'success' : 'error');

        //Status text(OK)
        statusTextEl.textContent = result.statusText || '';

        //Headers- shown only if available
        if (result.headers && result.headers.length > 0) {
            headersListEl.innerHTML = '';

            for (const [name, value] of result.headers) {
                const li = document.createElement('li');

                const nameSpan = document.createElement('span');
                nameSpan.className = 'header-name';
                nameSpan.textContent = name;

                const valueSpan = document.createElement('span');
                valueSpan.className = 'header-value';
                valueSpan.textContent = value;

                li.appendChild(nameSpan);
                li.appendChild(valueSpan);
                headersListEl.appendChild(li);
            }
            headersSectionEl.hidden = false;
        } else {
            headersSectionEl.hidden = true;
        }

        // Body — format as JSON if possible, otherwise show raw text
        if (result.data === null || result.data === undefined) {
            responseBodyEl.textContent = '(no body)';
        } else if (typeof result.data === 'string') {
            responseBodyEl.textContent = result.data;
        } else {
            responseBodyEl.textContent = JSON.stringify(result.data, null, 2);
        }

    }

    /**
     * State 2: Empty — the request succeeded but the body is empty.
     */
    function showEmpty() {
        hideAllStates();
        emptyEl.hidden = false;
    }

    /**
     * State 4: Error — show the decoded error and correlation ID.
     *
     * @param {object} result - The adapter failure result:
     *   { ok: false, error: { status, code, message }, requestId }
     */
    function showError(result) {
        hideAllStates();
        errorEl.hidden = false;
        errorMessageEl.textContent = result.error.message;
        errorRequestIdEl.textContent = `Request ID: ${result.requestId}`;
    }

    /**
     * State 5: Stale — show the indicator above the response.
     * The previous response stays visible; this marks it as unconfirmed.
     *
     * @param {string} message - The message to show in the indicator.
     */
    function showStale(message) {
        staleEl.hidden = false;
        staleTextEl.textContent = message;
    }

    /**
     * Hides the stale indicator.
     * Called when the refresh completes (data is now current).
     */
    function hideStale() {
        staleEl.hidden = true;
    }

    return {
        showLoading,
        showReady,
        showEmpty,
        showError,
        showStale,
        hideStale,
    };
}













