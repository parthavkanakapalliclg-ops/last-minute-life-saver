document.addEventListener('DOMContentLoaded', () => {
    // State
    let tasks = JSON.parse(localStorage.getItem('tasks')) || [];
    let apiKey = localStorage.getItem('geminiApiKey') || '';

    // DOM Elements
    const taskForm = document.getElementById('taskForm');
    const taskList = document.getElementById('taskList');
    const settingsBtn = document.getElementById('settingsBtn');
    const settingsModal = document.getElementById('settingsModal');
    const breakdownModal = document.getElementById('breakdownModal');
    const saveSettingsBtn = document.getElementById('saveSettingsBtn');
    const apiKeyInput = document.getElementById('apiKey');
    const modelSelect = document.getElementById('modelSelect');
    const fetchModelsBtn = document.getElementById('fetchModelsBtn');
    const prioritizeBtn = document.getElementById('prioritizeBtn');
    const toast = document.getElementById('toast');
    const aiLoader = document.getElementById('aiLoader');
    
    // Initialize
    apiKeyInput.value = apiKey;
    const savedManualModel = localStorage.getItem('geminiModelManual');
    if (savedManualModel) {
        modelSelect.innerHTML = `<option value="${savedManualModel}">${savedManualModel}</option>`;
        modelSelect.value = savedManualModel;
    }
    renderTasks();

    // Event Listeners
    taskForm.addEventListener('submit', (e) => {
        e.preventDefault();
        addTask();
    });

    settingsBtn.addEventListener('click', () => settingsModal.classList.remove('hidden'));
    
    saveSettingsBtn.addEventListener('click', () => {
        apiKey = apiKeyInput.value.trim();
        localStorage.setItem('geminiApiKey', apiKey);
        
        const manualModel = modelSelect.value;
        if (manualModel) {
            localStorage.setItem('geminiModelManual', manualModel);
        } else {
            localStorage.removeItem('geminiModelManual');
        }
        localStorage.removeItem('geminiModel'); // Reset auto model cache
        
        settingsModal.classList.add('hidden');
        showToast('Settings saved!');
    });

    fetchModelsBtn.addEventListener('click', async () => {
        const key = apiKeyInput.value.trim();
        if (!key) {
            showToast('Please enter an API key first.');
            return;
        }
        fetchModelsBtn.innerText = '...';
        try {
            const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${key}`);
            const data = await response.json();
            if (!response.ok) throw new Error(data.error?.message || 'Error');
            
            const validModels = data.models.filter(m => m.supportedGenerationMethods && m.supportedGenerationMethods.includes('generateContent'));
            
            modelSelect.innerHTML = '<option value="">Auto-select best model</option>';
            validModels.forEach(m => {
                const cleanName = m.name.replace('models/', '');
                const option = document.createElement('option');
                option.value = cleanName;
                option.innerText = m.displayName || cleanName;
                modelSelect.appendChild(option);
            });
            showToast('Models loaded!');
        } catch(e) {
            showToast('Failed to fetch models: ' + e.message);
        } finally {
            fetchModelsBtn.innerText = 'Fetch';
        }
    });

    document.querySelectorAll('.close-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.target.closest('.modal').classList.add('hidden');
        });
    });

    prioritizeBtn.addEventListener('click', aiPrioritize);

    // Core Functions
    function addTask() {
        const title = document.getElementById('taskTitle').value;
        const details = document.getElementById('taskDetails').value;
        const deadline = document.getElementById('taskDeadline').value;
        const effortInput = document.getElementById('taskEffort').value;

        const newTask = {
            id: Date.now().toString(),
            title,
            details,
            deadline,
            effort: effortInput ? parseFloat(effortInput) : "Estimating...", 
            createdAt: new Date().toISOString()
        };

        tasks.push(newTask);
        saveTasks();
        renderTasks();
        taskForm.reset();
        
        if (effortInput) {
            showToast('Task added!');
        } else {
            showToast('Task added! AI is estimating effort...');
            estimateTaskEffort(newTask.id); // Trigger AI estimation in the background
        }
    }

    function deleteTask(id) {
        tasks = tasks.filter(t => t.id !== id);
        saveTasks();
        renderTasks();
        showToast('Task completed!');
    }

    function saveTasks() {
        localStorage.setItem('tasks', JSON.stringify(tasks));
    }

    function renderTasks() {
        if (tasks.length === 0) {
            taskList.innerHTML = `
                <div class="empty-state">
                    <span class="material-icons-round">task_alt</span>
                    <p>No tasks yet. Add one above to get started!</p>
                </div>`;
            return;
        }

        taskList.innerHTML = '';
        tasks.forEach(task => {
            const deadlineDate = new Date(task.deadline);
            const isUrgent = (deadlineDate - new Date()) < (24 * 60 * 60 * 1000); // less than 24h

            const div = document.createElement('div');
            div.className = 'task-item glass-panel';
            div.innerHTML = `
                <div class="task-info">
                    <div class="task-title">${escapeHTML(task.title)}</div>
                    <div class="task-meta ${isUrgent ? 'urgent' : ''}">
                        <span title="Deadline"><span class="material-icons-round">schedule</span> ${deadlineDate.toLocaleString()}</span>
                        <span title="Effort"><span class="material-icons-round">timer</span> ${task.effort} hrs</span>
                    </div>
                </div>
                <div class="task-actions">
                    <button class="outline-btn ai-btn" onclick="window.triggerBreakdown('${task.id}')" title="AI Breakdown">
                        <span class="material-icons-round">psychology</span> Breakdown
                    </button>
                    <button class="outline-btn complete-btn" onclick="window.triggerDelete('${task.id}')" title="Mark Complete">
                        <span class="material-icons-round">check</span>
                    </button>
                </div>
            `;
            taskList.appendChild(div);
        });
    }

    // Global handlers for inline onclicks
    window.triggerDelete = deleteTask;
    window.triggerBreakdown = aiBreakdown;

    // AI Integration
    async function getAvailableModel(apiKey) {
        const manualModel = localStorage.getItem('geminiModelManual');
        if (manualModel) return manualModel;

        let cachedModel = localStorage.getItem('geminiModel');
        if (cachedModel) return cachedModel;

        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${apiKey}`);
        const data = await response.json();
        
        if (!response.ok) throw new Error(data.error?.message || 'Failed to list models');

        const validModels = data.models.filter(m => 
            m.supportedGenerationMethods && m.supportedGenerationMethods.includes('generateContent')
        );

        if (validModels.length === 0) throw new Error('No compatible models found.');

        // Look for ANY flash model first (as they are typically the free tier), then any pro model
        let selected = validModels.find(m => m.name.includes('flash')) || 
                       validModels.find(m => m.name.includes('pro')) || 
                       validModels[0];
                       
        const modelName = selected.name.replace('models/', '');
        localStorage.setItem('geminiModel', modelName);
        return modelName;
    }

    async function callGeminiAPI(prompt) {
        if (!apiKey) {
            settingsModal.classList.remove('hidden');
            throw new Error('Please enter your Gemini API Key first.');
        }

        const modelName = await getAvailableModel(apiKey);
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
        
        try {
            const response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{ parts: [{ text: prompt }] }]
                })
            });

            const data = await response.json();
            
            if (!response.ok) {
                throw new Error(data.error?.message || 'API Error');
            }

            return data.candidates[0].content.parts[0].text;
        } catch (error) {
            console.error('Gemini API Error:', error);
            showToast('AI Error: ' + error.message);
            throw error;
        }
    }

    async function aiPrioritize() {
        if (tasks.length < 2) {
            showToast('Add more tasks to prioritize!');
            return;
        }

        taskList.classList.add('hidden');
        aiLoader.classList.remove('hidden');
        prioritizeBtn.disabled = true;

        const tasksContext = tasks.map(t => 
            `ID: ${t.id} | Task: ${t.title} | Deadline: ${t.deadline} | Effort: ${t.effort}hrs`
        ).join('\n');

        const prompt = `
            You are an expert productivity coach. Analyze the following list of tasks.
            Consider the deadlines and estimated effort.
            Return ONLY a comma-separated list of Task IDs in the order they should be tackled, from most urgent/important to least.
            Do not include any other text or explanation.
            
            Tasks:
            ${tasksContext}
        `;

        try {
            const result = await callGeminiAPI(prompt);
            // Robust parsing: extract 13+ digit numbers (Date.now() IDs) in case Gemini adds conversational text
            const orderedIds = result.match(/\d{13,}/g) || [];
            
            // Reorder tasks array
            const newTasks = [];
            orderedIds.forEach(id => {
                const task = tasks.find(t => t.id === id);
                if (task) newTasks.push(task);
            });
            
            // Add any missing tasks at the end just in case
            tasks.forEach(t => {
                if (!newTasks.find(nt => nt.id === t.id)) newTasks.push(t);
            });

            tasks = newTasks;
            saveTasks();
            renderTasks();
            showToast('Tasks prioritized by AI!');
        } catch (error) {
            // Error already handled in callGeminiAPI
        } finally {
            taskList.classList.remove('hidden');
            aiLoader.classList.add('hidden');
            prioritizeBtn.disabled = false;
        }
    }

    async function aiBreakdown(id) {
        const task = tasks.find(t => t.id === id);
        if (!task) return;

        breakdownModal.classList.remove('hidden');
        document.getElementById('breakdownTaskTitle').innerText = task.title;
        const loader = document.getElementById('breakdownLoader');
        const content = document.getElementById('breakdownContent');
        
        loader.classList.remove('hidden');
        content.innerHTML = '';

        const prompt = `
            You are an expert productivity coach. The user has a task: "${task.title}".
            The deadline is ${task.deadline} and they estimate it will take ${task.effort} hours.
            ${task.details ? `\nAdditional requirements from user:\n${task.details}\n` : ''}
            
            Break this task down into 3 to 5 small, highly actionable steps to help them overcome procrastination and get started immediately.
            Provide the response in Markdown format. Be encouraging but concise.
        `;

        try {
            const result = await callGeminiAPI(prompt);
            loader.classList.add('hidden');
            
            // Render Markdown safely
            const rawHtml = marked.parse(result);
            content.innerHTML = DOMPurify.sanitize(rawHtml);
        } catch (error) {
            loader.classList.add('hidden');
            // Error handled
        }
    }

    async function estimateTaskEffort(id) {
        const taskIndex = tasks.findIndex(t => t.id === id);
        if (taskIndex === -1 || !apiKey) return;

        const task = tasks[taskIndex];
        const prompt = `
            Estimate the amount of effort in hours required to complete this task: "${task.title}".
            Return ONLY a number (e.g., 0.5, 1, 2.5). Do not include any other text or explanation.
            If you are unsure, provide a reasonable guess based on the task description.
        `;

        try {
            const result = await callGeminiAPI(prompt);
            const estimatedHours = parseFloat(result.trim());
            
            if (!isNaN(estimatedHours)) {
                tasks[taskIndex].effort = estimatedHours;
                saveTasks();
                renderTasks();
            } else {
                tasks[taskIndex].effort = "Unknown";
                saveTasks();
                renderTasks();
            }
        } catch (error) {
            tasks[taskIndex].effort = "Unknown";
            saveTasks();
            renderTasks();
        }
    }

    // Utilities
    function showToast(message) {
        toast.innerText = message;
        toast.classList.remove('hidden');
        setTimeout(() => toast.classList.add('hidden'), 3000);
    }

    function escapeHTML(str) {
        const div = document.createElement('div');
        div.textContent = str;
        return div.innerHTML;
    }
});
