'use strict';

const SAMPLE_DBML = `Project "電商與人資示範系統" {
  database_type: 'Oracle'
  Note: 'ToolDock DBML 編輯與查詢工具示範結構'
}

Enum order_status {
  pending [note: '待付款']
  paid [note: '已付款']
  shipped [note: '已出貨']
  cancelled [note: '已取消']
}

Table departments [headercolor: #1F4E79] {
  id integer [pk, increment, note: '部門編號']
  code varchar(20) [unique, not null, note: '部門代碼']
  name varchar(100) [not null, note: '部門名稱']

  Note: '公司組織部門'
}

Table employees [headercolor: #1F4E79] {
  id integer [pk, increment, note: '員工編號']
  dept_id integer [not null, note: '所屬部門']
  emp_no varchar(20) [unique, not null, note: '工號']
  name varchar(100) [not null, note: '姓名']
  email varchar(150) [unique]
  salary decimal(10, 2) [default: 0, note: '月薪']
  hired_at date [note: '到職日']

  indexes {
    (dept_id, name) [name: 'idx_emp_dept_name']
  }

  Note: '員工基本資料'
}

Table customers [headercolor: #2E7D32] {
  id integer [pk, increment]
  name varchar(100) [not null, note: '客戶名稱']
  email varchar(150) [unique, not null]
  created_at timestamp [default: \`CURRENT_TIMESTAMP\`]

  Note: '客戶資料'
}

Table orders [headercolor: #2E7D32] {
  id integer [pk, increment, note: '訂單編號']
  customer_id integer [not null]
  sales_emp_id integer [note: '負責業務']
  status order_status [not null, default: 'pending']
  total_amount decimal(12, 2) [not null, default: 0]
  created_at timestamp [default: \`CURRENT_TIMESTAMP\`]

  indexes {
    (customer_id, created_at) [name: 'idx_orders_cust_date']
  }

  Note: '訂單主檔'
}

Table order_items [headercolor: #2E7D32] {
  id integer [pk, increment]
  order_id integer [not null]
  product_name varchar(200) [not null]
  qty integer [not null, default: 1]
  unit_price decimal(10, 2) [not null]

  Note: '訂單明細'
}

TableGroup "組織" {
  departments
  employees
}

TableGroup "銷售" {
  customers
  orders
  order_items
}

Ref fk_emp_dept: employees.dept_id > departments.id [delete: restrict]
Ref fk_order_cust: orders.customer_id > customers.id [delete: restrict]
Ref fk_order_emp: orders.sales_emp_id > employees.id [delete: set null]
Ref fk_item_order: order_items.order_id > orders.id [delete: cascade]
`;

module.exports = { SAMPLE_DBML };
