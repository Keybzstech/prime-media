import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './index.css'

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('Website error:', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <main
          role="alert"
          style={{
            minHeight: '100vh',
            display: 'grid',
            placeContent: 'center',
            gap: 12,
            padding: 30,
            fontFamily: 'Inter, Arial, sans-serif',
            color: '#17243d',
            background: '#f3f5fa'
          }}
        >
          <h1 style={{ margin: 0, fontSize: 24 }}>THE PRIME MEDIA</h1>
          <h2 style={{ margin: 0, fontSize: 20 }}>We’re having trouble loading the newsroom.</h2>
          <p style={{ margin: 0, maxWidth: 560, lineHeight: 1.6 }}>
            Please refresh the page. If the problem continues, contact your newsroom administrator.
          </p>
          {import.meta.env.DEV && (
            <pre style={{ whiteSpace: 'pre-wrap', padding: 14, borderRadius: 8, background: '#fff1f2', color: '#991b1b' }}>
              {this.state.error.message}
            </pre>
          )}
        </main>
      )
    }
    return this.props.children
  }
}

const root = document.getElementById('root')

createRoot(root).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
)
