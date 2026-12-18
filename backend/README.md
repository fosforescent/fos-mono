# Fosforescent

> A distributed, collaborative workflow system that combines human and AI inputs through a visual graph-based interface.

## What Is Fosforescent?

Fosforescent aims to organize cooperative work through a graph of tasks, values, capabilities, and evidence. The [language design](../docs/language-design.md) defines the current request/modality model and its open semantics; this overview does not select a rewriting calculus or type system.

## Planned Features

- **Visual Graph Editor** - Directly manipulate task dependencies and workflows
- **Resource Allocation** - Track and allocate money, time, tools, and materials
- **Collaborative Decision Making** - Propose, vote on, and implement changes
- **Distributed Architecture** - Scoped peer requests and explicitly authorized, on-demand graph disclosure
- **Extensible Primitives** - Define custom evaluation handlers and effects

## Use Cases

- **Personal Projects** - Plan weddings, renovations, or other complex tasks
- **Community Initiatives** - Pool resources for neighborhood improvements
- **Cooperative Businesses** - Manage distributed teams and shared ownership
- **Decentralize Service Marketplace** - Eventually Fosforescent plans to connect providers with requesters through structured workflows and use platform fees to pay contributors for development of the platform

## Technical Foundation

Fosforescent combines concepts from:
- Content-addressable code (like Unison)
- Graph-based programming models
- Dependently typed functional languages
- Distributed consensus systems

Stored graph nodes use content addresses. Peers may provide native, graph-defined, or remote capabilities and deliver witnessed answers through continuations. A DHT, broadcast transport, or particular storage representation is not a core requirement; exchanged content remains subject to the serving capability's grants.

## Vision

Fosforescent aims to become the foundation for a new kind of digital cooperation—where complex workflows, resource allocation, and decision-making can happen transparently and asynchronously across distributed teams and communities.

The same row is read as constructor/projection or type/proof under its supplied modality. Merely displaying graph structure does not request execution.

## Contributing

I'm seeking contributors to help bring this vision to life! Contributors with interest and/or experience in any of these areas are especially welcome:

- Graph-based programming languages
- Dependent type systems
- Distributed systems and DHTs
- Visual programming interfaces
- Collaborative editing

If you're interested in helping push this project forward, please reach out at info@fosforescent.com
