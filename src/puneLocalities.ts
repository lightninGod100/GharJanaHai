export const puneLocalityGroups = [
  ['West IT (Baner?Hinjewadi)', ['Baner', 'Balewadi', 'Wakad', 'Hinjewadi', 'Pashan', 'Aundh', 'Bavdhan']],
  ['East IT (Kharadi?KP)', ['Kharadi', 'Viman Nagar', 'Magarpatta', 'Kalyani Nagar', 'Koregaon Park', 'Hadapsar', 'Wadgaon Sheri', 'Mundhwa', 'Wagholi']],
  ['Central & Kothrud', ['Kothrud', 'Erandwane', 'Model Colony', 'Deccan Gymkhana', 'Karve Nagar', 'Shivajinagar', 'Sadashiv Peth', 'Camp', 'Swargate', 'Warje']],
  ['South Pune', ['Sinhagad Road', 'Katraj', 'Kondhwa', 'NIBM', 'Dhayari', 'Narhe']],
  ['Northeast Pune', ['Vishrantwadi', 'Dhanori', 'Lohegaon']],
  ['Pimpri-Chinchwad', ['Bhosari', 'Pimpri', 'Chinchwad', 'Akurdi']],
] as const

export const puneLocalities = puneLocalityGroups.flatMap(([, areas]) => [...areas])
