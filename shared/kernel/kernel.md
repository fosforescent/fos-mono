Kernel
---

The following is aspirational design and shouldn't be taken as the current state of things


Requirements: 
---
- The kernel should be the basis for all clients, so it should work cross-platform
- 





The kernel is a capability mesh run by a decentralized handler system.  

Capability: 
- name



Handler: 
- 




Context:
- Map that associates handlers to capabilities
- Peers register to context and advertise handlers for various capabilities
- context is scope dependent, so shoudl be a map on a handler node
- provides "sub-peers" and "sub-capabilities", which may be exposed in various circumstances? 

- 


Each node does:
---
- advertise local capabilities
    - probably they should be queried, so ad-hoc capabilities can be created
    - how does history play in? 
- aggregates and re-advertises capabilities
- attach peer 
    - transmit/receive
    - can it be symmetric?) 
- query 
    - can it count as transmit/receive?)
    - how to do eval

- 



Each row does: 
---
- 



