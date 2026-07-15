# Nexify Robotics Copilot

A modern, document-grounded FRC (FIRST Robotics Competition) chatbot built with Node.js and Express. Provides citation-based answers using official FRC documentation.

## Features

- **Document-grounded responses**: Uses only official FRC documentation (Game Manual, Kitbot Guide, Java Guide)
- **Citation system**: Shows source and section for every answer
- **Modern UI**: Clean, responsive design with black and orange theme
- **Real-time chat**: Loading indicators and smooth interactions
- **Error handling**: Graceful handling of network and API errors

## Tech Stack

- **Backend**: Node.js + Express
- **Frontend**: HTML + Tailwind CSS (CDN) + Vanilla JavaScript
- **API**: Pollinations LLM (mistral model)
- **Knowledge Base**: Pre-chunked FRC documentation

## Prerequisites

- Node.js 18+ installed
- `frc_knowledge_chunks.json` file in the project directory

## Installation

1. Clone or download the project files
2. Install dependencies:
   ```bash
   npm init -y
   npm install express
   ```

3. Ensure you have the `frc_knowledge_chunks.json` file in the project directory

## Running Locally

1. Start the server:
   ```bash
   node server.js
   ```

2. Open your browser and navigate to:
   ```
   http://localhost:3000
   ```

The application will start and display the Nexify Robotics Copilot interface.

## Usage

1. Type your FRC-related question in the input box
2. Press Enter or click "Ask" to submit
3. View the response with citations below the answer
4. Continue chatting with the assistant

## API Endpoint

### POST /ask

**Request Body:**
```json
{
  "question": "Can I use aluminum for the robot frame?"
}
```

**Response:**
```json
{
  "answer": "Based on the provided documentation...",
  "usedChunks": [
    {
      "source": "Game Manual",
      "section": "R102 - Robot Materials"
    }
  ]
}
```

## Project Structure

```
├── server.js                 # Express backend server
├── index.html               # Frontend UI
├── frc_knowledge_chunks.json # Knowledge base (required)
├── package.json             # Node.js dependencies
└── README.md               # This file
```

## Key Features

### Retrieval System
- Keyword-based chunk scoring
- Priority ordering: Game Manual > Kitbot Guide > Java Guide
- Top 4 most relevant chunks selected
- Automatic truncation for optimal API usage

### Response Rules
- Never answers without citations
- Returns "I could not find this in the provided documents." when no relevant chunks found
- Quotes exact rule numbers when present
- Strict adherence to provided documentation only

### Design
- **Primary Color**: #ff7a00 (orange)
- **Secondary Color**: #0f0f0f (near-black)
- **Background**: Dark gray/black theme
- **Responsive**: Works on desktop and mobile

## Environment Variables

- `PORT`: Server port (default: 3000)

## Error Handling

- Network errors: Displayed as user-friendly messages
- API errors: Graceful fallback with retry suggestions
- Input validation: 500 character limit, empty input protection

## Built By

Doruk Doğular

## License

This project is for educational and FRC team use.
