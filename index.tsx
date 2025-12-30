
import { GoogleGenAI, Chat } from "@google/genai";
import { marked } from 'marked';

const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });

document.addEventListener('DOMContentLoaded', () => {
  const searchForm = document.getElementById('searchForm') as HTMLFormElement;
  const searchInput = document.getElementById('searchInput') as HTMLInputElement;
  const resultsDiv = document.getElementById('results') as HTMLDivElement;
  const prevButton = document.getElementById('prevButton') as HTMLButtonElement;
  const nextButton = document.getElementById('nextButton') as HTMLButtonElement;
  const modal = document.getElementById('entityModal') as HTMLDivElement;
  const modalContent = document.getElementById('modalBody') as HTMLDivElement;
  const closeModal = document.getElementById('closeModal') as HTMLButtonElement;
  
  let currentPage = 0;
  let totalResults: any[] = [];
  let chat: Chat | null = null;
  const chatForm = document.getElementById('chatForm') as HTMLFormElement;
  const chatInput = document.getElementById('chatInput') as HTMLInputElement;
  const chatMessages = document.getElementById('chatMessages') as HTMLDivElement;

  // Initial State
  resultsDiv.innerHTML = `
    <div class="initial-state">
      <div class="welcome-icon">🔍</div>
      <h2>Start Exploring Wikidata</h2>
      <p>Enter a person, place, or thing to see structured data and chat with AI.</p>
      <div class="examples">
        <button class="example-btn" data-query="Solar System">Solar System</button>
        <button class="example-btn" data-query="Renaissance Painters">Renaissance Painters</button>
        <button class="example-btn" data-query="Video Game Consoles">Gaming Consoles</button>
      </div>
    </div>`;

  // Delegate example button clicks
  document.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    if (target.classList.contains('example-btn')) {
      searchInput.value = target.getAttribute('data-query') || '';
      searchForm.dispatchEvent(new Event('submit'));
    }
  });

  async function fetchEntityImage(entityId: string): Promise<string | null> {
    try {
      const response = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${entityId}&property=P18&format=json&origin=*`);
      const data = await response.json();
      if (data.claims?.P18?.[0]) {
        const filename = data.claims.P18[0].mainsnak.datavalue.value;
        const encodedFilename = encodeURIComponent(filename);
        const imageInfoResponse = await fetch(`https://commons.wikimedia.org/w/api.php?action=query&titles=File:${encodedFilename}&prop=imageinfo&iiprop=url&format=json&origin=*`);
        const imageData = await imageInfoResponse.json();
        const pages = imageData.query.pages;
        const pageId = Object.keys(pages)[0];
        return pages[pageId].imageinfo?.[0]?.url || null;
      }
    } catch (e) { console.error(e); }
    return null;
  }

  async function fetchDetailedEntity(entityId: string) {
    modalContent.innerHTML = '<div class="loader-container"><div class="spinner"></div><p>Fetching deep dive data...</p></div>';
    modal.classList.add('active');

    try {
      const response = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${entityId}&format=json&origin=*`);
      const data = await response.json();
      const entity = data.entities[entityId];
      
      const claims = entity.claims || {};
      const propIds = Object.keys(claims).slice(0, 15); // Top 15 properties
      
      // Fetch property labels
      const propLabelsResponse = await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${propIds.join('|')}&props=labels&languages=en&format=json&origin=*`);
      const propLabelsData = await propLabelsResponse.json();

      let claimsHtml = '<ul class="claims-list">';
      for (const pid of propIds) {
        const label = propLabelsData.entities[pid]?.labels?.en?.value || pid;
        const claimValue = claims[pid][0].mainsnak.datavalue?.value;
        let displayValue = 'Unknown';
        
        if (typeof claimValue === 'string') displayValue = claimValue;
        else if (claimValue?.text) displayValue = claimValue.text;
        else if (claimValue?.id) displayValue = `<button class="inline-link" onclick="window.fetchDetailedEntity('${claimValue.id}')">${claimValue.id}</button>`;
        else if (claimValue?.amount) displayValue = claimValue.amount;

        claimsHtml += `<li><strong>${label}:</strong> <span>${displayValue}</span></li>`;
      }
      claimsHtml += '</ul>';

      modalContent.innerHTML = `
        <div class="modal-header-info">
          <h2>${entity.labels?.en?.value || entityId}</h2>
          <p class="modal-desc">${entity.descriptions?.en?.value || ''}</p>
        </div>
        <div class="modal-section">
          <h3>Key Properties</h3>
          ${claimsHtml}
        </div>
        <a href="https://www.wikidata.org/wiki/${entityId}" target="_blank" class="external-link">View Full Record on Wikidata ↗</a>
      `;
    } catch (err) {
      modalContent.innerHTML = '<p class="error">Failed to load detailed data.</p>';
    }
  }

  // Attach to window for global access from strings
  (window as any).fetchDetailedEntity = fetchDetailedEntity;

  closeModal.onclick = () => modal.classList.remove('active');
  window.onclick = (e) => { if (e.target === modal) modal.classList.remove('active'); };

  function displayResults(page: number) {
    const perPage = 12;
    const start = page * perPage;
    const end = start + perPage;
    const pageResults = totalResults.slice(start, end);

    resultsDiv.innerHTML = `<div class="results-grid">${pageResults.map(entity => `
      <div class="entity-card" onclick="window.fetchDetailedEntity('${entity.id}')">
        <div class="card-image-container">
          ${entity.imageUrl ? `<img src="${entity.imageUrl}" alt="${entity.label}" class="card-image">` : `<div class="card-placeholder">${entity.label?.[0] || 'W'}</div>`}
        </div>
        <div class="card-content">
          <h3>${entity.label || entity.id}</h3>
          <p class="card-desc">${entity.description || 'No description'}</p>
          <span class="card-id">${entity.id}</span>
        </div>
      </div>
    `).join('')}</div>`;

    prevButton.disabled = page === 0;
    nextButton.disabled = end >= totalResults.length;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  searchForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const searchTerm = searchInput.value.trim();
    if (!searchTerm) return;

    resultsDiv.innerHTML = '<div class="loader-container"><div class="spinner"></div><p>Searching the knowledge graph...</p></div>';
    chat = null;
    chatMessages.innerHTML = '';

    try {
      const response = await fetch(`https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&search=${encodeURIComponent(searchTerm)}&limit=48&origin=*`);
      const data = await response.json();

      if (data.search?.length > 0) {
        totalResults = await Promise.all(data.search.map(async (entity: any) => {
          const imageUrl = await fetchEntityImage(entity.id);
          return { ...entity, imageUrl };
        }));
        currentPage = 0;
        displayResults(currentPage);
      } else {
        totalResults = [];
        resultsDiv.innerHTML = '<div class="empty-state">No matching entities found. Try a broader term.</div>';
      }
    } catch (error) {
      resultsDiv.innerHTML = '<p class="error">Connectivity error. Please try again.</p>';
    }
  });

  prevButton.onclick = () => { currentPage--; displayResults(currentPage); };
  nextButton.onclick = () => { currentPage++; displayResults(currentPage); };

  function appendMessage(role: 'user' | 'model', content: string, isHtml = false, sources: any[] = []): HTMLDivElement {
    const messageEl = document.createElement('div');
    messageEl.className = `message ${role}`;
    
    let sourcesHtml = '';
    if (sources && sources.length > 0) {
      sourcesHtml = `
        <div class="message-sources">
          <p>Sources:</p>
          <ul>
            ${sources.map(s => `<li><a href="${s.web?.uri || '#'}" target="_blank">${s.web?.title || 'Link'}</a></li>`).join('')}
          </ul>
        </div>`;
    }

    messageEl.innerHTML = `
      <div class="message-bubble">
        <div class="message-text"></div>
        ${sourcesHtml}
      </div>`;

    const textEl = messageEl.querySelector('.message-text') as HTMLDivElement;
    if (isHtml) textEl.innerHTML = content;
    else textEl.textContent = content;
    
    chatMessages.appendChild(messageEl);
    chatMessages.scrollTop = chatMessages.scrollHeight;
    return messageEl;
  }

  chatForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (!text) return;
    
    appendMessage('user', text);
    chatInput.value = '';

    if (!chat) {
      const resultsContext = totalResults.slice(0, 10).map(r => `- ${r.label} (${r.id}): ${r.description || 'No description'}`).join('\n');
      const systemInstruction = `You are a Wikidata Expert. Use the current search results as primary context:
${resultsContext}

If a user asks about something not in these results, use Google Search to find relevant facts. 
Always include clickable Wikidata links for QIDs. Format your response in Markdown.`;
      
      chat = ai.chats.create({
        model: 'gemini-3-flash-preview',
        config: {
          systemInstruction: systemInstruction,
          tools: [{ googleSearch: {} }]
        },
      });
    }

    const modelMessageEl = appendMessage('model', '<div class="typing">...</div>', true);
    const modelTextEl = modelMessageEl.querySelector('.message-text') as HTMLDivElement;

    try {
      const response = await chat.sendMessage({ message: text });
      const grounding = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      
      modelTextEl.innerHTML = marked.parse(response.text) as string;
      
      if (grounding.length > 0) {
        const sourcesDiv = document.createElement('div');
        sourcesDiv.className = 'message-sources';
        sourcesDiv.innerHTML = '<p>Search Sources:</p><ul>' + 
          grounding.map((g: any) => g.web ? `<li><a href="${g.web.uri}" target="_blank">${g.web.title}</a></li>` : '').join('') + 
          '</ul>';
        modelMessageEl.querySelector('.message-bubble')?.appendChild(sourcesDiv);
      }

      chatMessages.scrollTop = chatMessages.scrollHeight;
    } catch (err) {
      modelTextEl.innerHTML = `<span class="error">Assistant unavailable.</span>`;
    }
  });
});
